import { z } from "zod";
import { runTurn } from "@/agent/genie";
import { handle, json, readJson, requireUser } from "@/lib/http";

export const maxDuration = 300;

const ChatInput = z.object({
  message: z.string().trim().min(1).max(2000),
  conversation_id: z.string().uuid().nullish(),
});

// A small per-user limit so one account cannot run up the AI bill.
// (Kept in memory: enough for one server; a shared store would be needed for many.)
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 15;
const recent = new Map<string, number[]>();

function allowed(userId: string): boolean {
  const now = Date.now();
  const times = (recent.get(userId) ?? []).filter((t) => now - t < WINDOW_MS);
  if (times.length >= MAX_PER_WINDOW) return false;
  times.push(now);
  recent.set(userId, times);
  return true;
}

// POST /api/chat  { message, conversation_id? }
// Streams newline-delimited JSON events: text, tool_call, tool_result, done, error.
export const POST = handle(async (req) => {
  const user = await requireUser(req);
  const { message, conversation_id } = ChatInput.parse(await readJson(req));
  if (!allowed(user.id)) {
    return json({ error: { code: "RATE_LIMITED", message: "Too many messages. Wait a minute and try again." } }, 429);
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      for await (const event of runTurn(user, conversation_id ?? null, message)) {
        controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" },
  });
});
