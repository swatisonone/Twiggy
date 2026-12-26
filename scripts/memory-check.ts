// Checks the 30-day preference memory end to end: places a few orders for a fresh user,
// reads get_preferences over MCP, then asks Genie for "the usual" and for something vague.
//
//   npx tsx --env-file=.env scripts/memory-check.ts

import pg from "pg";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const BASE = (process.env.BASE_URL || "http://localhost:3000").replace(/\/$/, "");
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
let failed = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  -> ${JSON.stringify(detail).slice(0, 300)}`}`);
};

async function main() {
  const { token } = await (await fetch(`${BASE}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 }) })).json();
  const mcp = new Client({ name: "memory-check", version: "1.0.0" });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await mcp.callTool({ name, arguments: args });
    return JSON.parse((r.content as { text?: string }[]).map((c) => c.text ?? "").join(""));
  };
  const order = async (dishId: string) => {
    await call("add_to_cart", { dish_id: dishId });
    const p = await call("preview_order");
    return call("place_order", { confirmation_id: p.confirmation_id });
  };
  const say = async (message: string) => {
    const res = await fetch(`${BASE}/api/chat`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ message }) });
    let reply = "";
    const tools: string[] = [];
    for (const line of (await res.text()).split("\n").filter(Boolean)) {
      const e = JSON.parse(line);
      if (e.type === "text") reply += e.delta;
      if (e.type === "tool_call") tools.push(e.name);
    }
    console.log(`\nUSER: ${message}\n  tools: ${tools.join(", ")}\nGENIE: ${reply}\n`);
    return { reply, tools };
  };

  const empty = await call("get_preferences");
  check("a new user has no preferences yet", empty.order_count === 0 && empty.favourite_dishes.length === 0, empty);

  // D0008 Masala Dosa (Regular) twice, D0013 Idli Sambar once, one cancelled order, one order 40 days old.
  await order("D0008");
  await order("D0008");
  await order("D0013");
  const cancelled = await order("D0001");
  await call("cancel_order", { order_id: cancelled.order_id });
  const old = await order("D0012");
  await db.query(`UPDATE orders SET placed_at = now() - interval '40 days' WHERE id = $1`, [old.order_id]);

  const p = await call("get_preferences");
  check("counts only the 3 live orders from the last 30 days", p.order_count === 3, p);
  check("the most ordered dish comes first", p.favourite_dishes[0]?.dish_id === "D0008" && p.favourite_dishes[0]?.times_ordered === 2, p.favourite_dishes);
  check("cancelled and 40-day-old orders are left out", !p.favourite_dishes.some((d: any) => ["D0001", "D0012"].includes(d.dish_id)), p.favourite_dishes);
  check("favourite restaurant and cuisine are filled in", p.favourite_restaurants[0]?.orders === 3 && p.favourite_cuisines[0]?.cuisine === "South Indian", p);

  const usual = await say("The usual, please.");
  const cart = await call("view_cart");
  check('"the usual" puts the most ordered dish in the cart and previews it', cart.items.length === 1 && cart.items[0].dish_id === "D0008" && usual.tools.includes("preview_order") && !usual.tools.includes("place_order"), cart.items);
  await call("clear_cart");

  const vague = await say("Something nice.");
  check("a vague request gets one question that offers the usual", /masala dosa/i.test(vague.reply) && vague.reply.includes("?") && !vague.tools.includes("add_to_cart"), vague.reply);

  await mcp.close();
  await db.end();
  console.log(`\n${failed ? `${failed} failed` : "all passed"}`);
  process.exit(failed ? 1 : 0);
}
main().catch(async (err) => { console.error(err); await db.end().catch(() => {}); process.exit(1); });
