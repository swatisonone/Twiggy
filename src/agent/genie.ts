// Genie: Twiggy's own agent. One Claude model, the Twiggy MCP tools, and a plain loop:
//
//   send the conversation -> Claude answers with text and/or tool calls
//   -> run each tool call through MCP -> send the results back -> repeat
//
// until Claude answers without calling a tool. The loop yields events as it goes,
// so the browser can show the reply and the tool calls live.

import Anthropic from "@anthropic-ai/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { User } from "@/lib/auth";
import { dishOptions, getPreferences } from "@/lib/commerce";
import { q } from "@/lib/db";
import { momentFor } from "@/lib/moment";
import { buildMcpServer } from "@/mcp/server";
import { systemPrompt } from "./prompt";

type Messages = Anthropic.Beta.BetaMessageParam[];

export type GenieEvent =
  | { type: "text"; delta: string }
  | { type: "tool_call"; id: string; name: string; input: unknown }
  | { type: "tool_result"; id: string; name: string; ok: boolean; output: unknown; ms: number }
  | { type: "options"; options: Awaited<ReturnType<typeof dishOptions>> }
  | { type: "done"; conversation_id: string; stats: TurnStats }
  | { type: "error"; message: string };

export type TurnStats = {
  model: string;
  tool_calls: number;
  latency_ms: number;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
};

const MODEL = process.env.GENIE_MODEL || "claude-opus-5-6";
const EFFORT = (process.env.GENIE_EFFORT || "low") as "low" | "medium" | "high";
const MAX_STEPS = 12; // model calls per user message; stops a runaway loop

// US dollars per million tokens: [input, output, cache read, cache write]. Used for the cost estimate.
const PRICES: Record<string, [number, number, number, number]> = {
  "claude-opus-5-6": [4, 20, 0.2, 5],
  "claude-sonnet-5-6": [2, 10, 0.1, 2.5],
  "claude-haiku-5-5": [0.1, 0.5, 0.01, 0.125],
};

// The API key is read from ANTHROPIC_API_KEY on the server, at run time. It is never sent to the browser.
let client: Anthropic | undefined;
const anthropic = () => (client ??= new Anthropic());

// The one tool that is not an MCP tool: it only draws clickable cards in Genie's own chat,
// so other MCP clients have no use for it. It cannot change the cart or place anything.
const SHOW_OPTIONS: Anthropic.Beta.BetaTool = {
  name: "show_options",
  description:
    "Shows the user up to 4 dishes as clickable cards (name, restaurant, price, delivery time). Call it whenever " +
    "your reply offers dishes to choose between. Clicking a card sends you the user's choice as their next message.",
  input_schema: {
    type: "object",
    properties: { dish_ids: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 4, description: 'Dish ids, best first, e.g. ["D0001", "D0042"]' } },
    required: ["dish_ids"],
  },
  eager_input_streaming: true,
};

/** Connects an MCP client to the Twiggy MCP server for this user, in memory (same tools as /mcp, no network hop). */
async function connectTools(user: User) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await buildMcpServer(user).connect(serverSide);
  const mcp = new Client({ name: "genie", version: "1.0.0" });
  await mcp.connect(clientSide);
  const { tools } = await mcp.listTools();
  const forClaude: Anthropic.Beta.BetaTool[] = tools.map((t) => ({
    name: t.name,
    description: t.description ?? "",
    input_schema: t.inputSchema as Anthropic.Beta.BetaTool.InputSchema,
    eager_input_streaming: true, // inputs stream as written; the MCP server validates them with Zod
  }));
  return { mcp, tools: [...forClaude, SHOW_OPTIONS] };
}

/** Text of an MCP tool result, and whether it was an error. */
function readResult(result: Awaited<ReturnType<Client["callTool"]>>) {
  const blocks = (result.content ?? []) as { type: string; text?: string }[];
  const text = blocks.map((b) => (b.type === "text" ? b.text : "")).join("");
  return { text, ok: !result.isError };
}

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

/**
 * Handles one user message. Loads the stored conversation, runs the loop, saves the
 * conversation, and yields events along the way.
 */
export async function* runTurn(user: User, conversationId: string | null, userText: string): AsyncGenerator<GenieEvent> {
  const started = Date.now();
  const stats: TurnStats = { model: MODEL, tool_calls: 0, latency_ms: 0, input_tokens: 0, output_tokens: 0, cost_usd: 0 };

  // The whole conversation is stored and only ever appended to, so every request
  // continues exactly where the last one ended (tool calls and results included).
  let messages: Messages = [];
  if (conversationId) {
    const rows = await q<{ messages: Messages }>("SELECT messages FROM conversations WHERE id = $1 AND user_id = $2", [
      conversationId,
      user.id,
    ]);
    if (rows[0]) messages = rows[0].messages;
    else conversationId = null;
  }
  messages.push({ role: "user", content: userText });

  const { mcp, tools } = await connectTools(user);
  // Preference memory: read once per message, so every model call in this turn sees the same text.
  // Time of day and weather are read once per message too.
  const [preferences, moment] = await Promise.all([getPreferences(user), momentFor(user)]);
  const system = systemPrompt(user, preferences, moment);

  // The turn gate ("wait for yes", in code). A confirmation id created during this turn
  // has not been seen by the user yet, so place_order may not use it in this same turn.
  // The same goes for a second confirmation that was only just requested.
  const notYetShown = new Set<string>();
  let saidSomething = false; // has any text been streamed earlier in this turn?

  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      const stream = anthropic().beta.messages.stream({
        model: MODEL,
        max_tokens: 16000,
        system,
        tools,
        messages,
        output_config: { effort: EFFORT },
        cache_control: { type: "ephemeral" }, // reuse the unchanged start of the conversation at lower cost
        // If a safety filter declines a request, let the API retry it on its default fallback model.
        ...(MODEL.includes("haiku") ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
      });

      let wroteText = false;
      for await (const event of stream) {
        if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
          // Text written after a round of tool calls starts on a new paragraph.
          if (!wroteText && saidSomething) yield { type: "text", delta: "\n\n" };
          wroteText = true;
          saidSomething = true;
          yield { type: "text", delta: event.delta.text };
        }
      }
      const message = await stream.finalMessage();

      const u = message.usage;
      const [pIn, pOut, pRead, pWrite] = PRICES[MODEL] ?? PRICES["claude-opus-5-6"];
      stats.input_tokens += u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
      stats.output_tokens += u.output_tokens;
      stats.cost_usd +=
        (u.input_tokens * pIn +
          u.output_tokens * pOut +
          (u.cache_read_input_tokens ?? 0) * pRead +
          (u.cache_creation_input_tokens ?? 0) * pWrite) /
        1_000_000;

      messages.push({ role: "assistant", content: message.content as Anthropic.Beta.BetaContentBlockParam[] });

      // Tools run only when Claude stopped to call them. Any other stop ends the turn.
      if (message.stop_reason !== "tool_use") {
        if (message.stop_reason === "refusal") yield { type: "text", delta: "Sorry, I can't help with that request." };
        if (message.stop_reason === "max_tokens") yield { type: "text", delta: " (reply cut short)" };
        break;
      }

      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const block of message.content) {
        if (block.type !== "tool_use") continue;
        stats.tool_calls++;
        const input = (block.input ?? {}) as Record<string, unknown>;
        yield { type: "tool_call", id: block.id, name: block.name, input };

        const t0 = Date.now();
        let text: string;
        let ok: boolean;
        const confId = typeof input.confirmation_id === "string" ? input.confirmation_id : "";

        if (block.name === "place_order" && notYetShown.has(confId)) {
          ok = false;
          text = JSON.stringify({
            error: {
              code: "WAIT_FOR_USER",
              message:
                "Order NOT placed. The user has not replied since this summary or question was produced. " +
                "Show it to the user now, end your reply, and place the order only after they answer yes.",
            },
          });
        } else if (block.name === "show_options") {
          // Validate the input ourselves (it does not pass through the MCP server), then look the dishes up.
          const ids = Array.isArray(input.dish_ids) ? input.dish_ids.filter((x): x is string => typeof x === "string") : [];
          const options = await dishOptions(user, ids);
          ok = options.length > 0;
          text = ok
            ? JSON.stringify({ shown: options, note: "The user now sees these as clickable cards. Do not repeat every detail in text." })
            : JSON.stringify({ error: { code: "NO_OPTIONS", message: "None of these dishes can be offered to this user." } });
          if (ok) yield { type: "options", options };
        } else {
          ({ text, ok } = readResult(await mcp.callTool({ name: block.name, arguments: input })));
          const data = parse(text) as { confirmation_id?: string; error?: { code?: string } };
          if (block.name === "preview_order" && ok && data.confirmation_id) notYetShown.add(data.confirmation_id);
          if (block.name === "place_order" && data.error?.code === "NEEDS_RECONFIRMATION") notYetShown.add(confId);
        }

        yield { type: "tool_result", id: block.id, name: block.name, ok, output: parse(text), ms: Date.now() - t0 };
        results.push({ type: "tool_result", tool_use_id: block.id, content: text, is_error: !ok });
      }
      // All results of one assistant message go back together in a single user message.
      messages.push({ role: "user", content: results });
    }

    // Save the conversation (append-only: we store what we sent plus what came back).
    if (conversationId) {
      await q("UPDATE conversations SET messages = $2::jsonb, updated_at = now() WHERE id = $1 AND user_id = $3", [
        conversationId,
        JSON.stringify(messages),
        user.id,
      ]);
    } else {
      const rows = await q<{ id: string }>("INSERT INTO conversations (user_id, messages) VALUES ($1, $2::jsonb) RETURNING id", [
        user.id,
        JSON.stringify(messages),
      ]);
      conversationId = rows[0].id;
    }

    stats.latency_ms = Date.now() - started;
    stats.cost_usd = Math.round(stats.cost_usd * 1e5) / 1e5;
    yield { type: "done", conversation_id: conversationId, stats };
  } catch (err) {
    // Typed SDK errors, most specific first. The message shown to the user never includes key material.
    if (err instanceof Anthropic.AuthenticationError) yield { type: "error", message: "The AI service rejected the server's API key." };
    else if (err instanceof Anthropic.RateLimitError) yield { type: "error", message: "Genie is busy right now. Please try again in a moment." };
    else if (err instanceof Anthropic.APIError) yield { type: "error", message: `The AI service returned an error (${err.status ?? "network"}).` };
    else {
      console.error("Genie error:", err instanceof Error ? err.message : err);
      yield { type: "error", message: "Something went wrong while handling that message." };
    }
  } finally {
    await mcp.close().catch(() => {});
  }
}
