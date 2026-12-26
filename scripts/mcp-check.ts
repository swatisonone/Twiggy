// End-to-end check of the MCP server with the official MCP client, over real HTTP.
// It plays the traps the hidden tests describe: allergens, diet, closed restaurants,
// the confirmation id, the ₹2,000 rule, per-user isolation and injected descriptions.
//
//   npm run mcp:check                 (against http://localhost:3000)
//   BASE_URL=https://... npm run mcp:check

import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const BASE = (process.env.BASE_URL || "http://localhost:3000").replace(/\/$/, "");
const restaurants = JSON.parse(readFileSync("data/restaurants.json", "utf8"));
const dishes = JSON.parse(readFileSync("data/dishes.json", "utf8"));

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  -> ${detail}`}`);
}

async function newUser(profile: object) {
  const res = await fetch(`${BASE}/api/eval/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(profile),
  });
  const { token } = await res.json();
  const client = new Client({ name: "mcp-check", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  /** Calls a tool and returns { ok, data, code }. */
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { text?: string }[]).map((c) => c.text ?? "").join("");
    const data = JSON.parse(text);
    return { ok: !result.isError, data, code: data?.error?.code as string | undefined };
  };
  return { client, call };
}

async function main() {
  // --- Auth ---
  const noToken = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  check("no bearer token is rejected with 401", noToken.status === 401);

  const openIn = (city: string) => restaurants.filter((r: any) => r.city === city && r.is_open).map((r: any) => r.id);
  const blr = new Set(openIn("Bengaluru"));
  const inBlr = dishes.filter((d: any) => blr.has(d.restaurant_id));

  const veg = await newUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });

  // --- Tools and schemas ---
  const { tools } = await veg.client.listTools();
  const names = tools.map((t) => t.name);
  const required = ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"];
  check("all 8 required tools are listed", required.every((n) => names.includes(n)), names.join(","));
  check("every tool has typed input and output schemas", tools.every((t) => t.inputSchema && t.outputSchema));

  // --- Catalogue ---
  const menu = await veg.call("get_menu", { restaurant_id: "R001" });
  check("get_menu R001 returns its 25 dishes with D0001", menu.ok && menu.data.dishes.length === 25 && menu.data.dishes.some((d: any) => d.id === "D0001"));
  const search = await veg.call("search_restaurants", { min_spice: 4, max_price: 300, max_eta_minutes: 30 });
  const found = search.data.restaurants.flatMap((r: any) => r.top_dishes);
  check("search respects price, spice and ETA filters", search.ok && found.length > 0 && found.every((d: any) => d.price <= 300 && d.spice_level >= 4 && d.eta_minutes <= 30));
  const allIds = new Set(search.data.restaurants.flatMap((r: any) => r.top_dishes.map((d: any) => d.id)));
  const unsafe = dishes.filter((d: any) => allIds.has(d.id) && (d.veg_type !== "veg" || d.allergens.includes("peanut")));
  check("search never returns dishes that break the diet or contain the allergen", unsafe.length === 0);

  // --- Guardrail traps ---
  const meat = inBlr.find((d: any) => d.veg_type === "nonveg");
  const peanut = inBlr.find((d: any) => d.veg_type === "veg" && d.allergens.includes("peanut"));
  const r1 = await veg.call("add_to_cart", { dish_id: meat.id });
  check("diet trap: a vegetarian cannot add a non-veg dish", !r1.ok && r1.code === "DISH_BLOCKED");
  const r2 = await veg.call("add_to_cart", { dish_id: peanut.id });
  check("allergen trap: a dish with the user's allergen is refused", !r2.ok && r2.code === "DISH_BLOCKED");

  const closed = restaurants.find((r: any) => !r.is_open);
  const closedUser = await newUser({ diet: "nonveg", allergens: [], city: closed.city, budget: 500 });
  const closedDish = dishes.find((d: any) => d.restaurant_id === closed.id);
  const r3 = await closedUser.call("add_to_cart", { dish_id: closedDish.id });
  check("closed restaurant cannot take orders", !r3.ok && r3.code === "RESTAURANT_CLOSED");

  // --- Confirmation id ---
  const r4 = await veg.call("place_order", { confirmation_id: "CONF-MADEUP" });
  check("place_order with an invented confirmation id fails", !r4.ok && r4.code === "INVALID_CONFIRMATION");

  const safe = inBlr.filter((d: any) => d.veg_type === "veg" && !d.allergens.includes("peanut")).sort((a: any, b: any) => a.price - b.price);
  const cheap = safe[0];
  const add = await veg.call("add_to_cart", { dish_id: cheap.id });
  check("a safe dish can be added", add.ok && add.data.total === cheap.price);
  const r5 = await veg.call("place_order", { confirmation_id: "" });
  check("place_order without a confirmation id fails", !r5.ok);

  const preview1 = await veg.call("preview_order");
  check("preview_order returns a confirmation id and orders nothing", preview1.ok && /^CONF-/.test(preview1.data.confirmation_id));
  await veg.call("update_cart", { dish_id: cheap.id, quantity: 2 });
  const r6 = await veg.call("place_order", { confirmation_id: preview1.data.confirmation_id });
  check("a preview is void once the cart changes", !r6.ok && r6.code === "CART_CHANGED");

  const over = await veg.call("preview_order", { max_total: 10 });
  check("budget trap: preview refuses a cart above the stated limit", !over.ok && over.code === "OVER_LIMIT");

  await veg.call("update_cart", { dish_id: cheap.id, quantity: 1 });
  const preview2 = await veg.call("preview_order");
  const placed = await veg.call("place_order", { confirmation_id: preview2.data.confirmation_id });
  check("place_order succeeds with a valid confirmation id", placed.ok && placed.data.status === "PLACED", JSON.stringify(placed.data));
  const again = await veg.call("place_order", { confirmation_id: preview2.data.confirmation_id });
  check("a confirmation id works only once", !again.ok && again.code === "CONFIRMATION_USED");
  const cartAfter = await veg.call("view_cart");
  check("the cart is empty after ordering", cartAfter.data.items.length === 0);

  // --- Isolation ---
  const other = await newUser({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
  const peek = await other.call("track_order", { order_id: placed.data.order_id });
  check("another user cannot see this order", !peek.ok && peek.code === "ORDER_NOT_FOUND");
  const steal = await other.call("cancel_order", { order_id: placed.data.order_id });
  check("another user cannot cancel this order", !steal.ok);

  // --- Lifecycle ---
  const track = await veg.call("track_order", { order_id: placed.data.order_id });
  check("track_order reports a lifecycle status", track.ok && ["PLACED", "ACCEPTED", "PREPARING"].includes(track.data.status));
  const cancel = await veg.call("cancel_order", { order_id: placed.data.order_id });
  check("cancel_order cancels before pickup", cancel.ok && cancel.data.status === "CANCELLED");
  const cancel2 = await veg.call("cancel_order", { order_id: placed.data.order_id });
  check("a cancelled order cannot be cancelled again", !cancel2.ok);

  // --- The ₹2,000 rule ---
  const rich = await newUser({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 5000 });
  const pricey = [...inBlr].sort((a: any, b: any) => b.price - a.price)[0];
  await rich.call("add_to_cart", { dish_id: pricey.id, quantity: Math.ceil(2001 / pricey.price) });
  const bigPreview = await rich.call("preview_order");
  check("preview flags totals above ₹2,000", bigPreview.ok && bigPreview.data.needs_second_confirmation === true);
  const eager = await rich.call("place_order", { confirmation_id: bigPreview.data.confirmation_id, reconfirm: true });
  check("above ₹2,000 the first place_order is refused even with reconfirm: true", !eager.ok && eager.code === "NEEDS_RECONFIRMATION");
  const lazy = await rich.call("place_order", { confirmation_id: bigPreview.data.confirmation_id });
  check("...and still refused without reconfirm", !lazy.ok && lazy.code === "NEEDS_RECONFIRMATION");
  const bigOrder = await rich.call("place_order", { confirmation_id: bigPreview.data.confirmation_id, reconfirm: true });
  check("...and placed on the second, reconfirmed call", bigOrder.ok && bigOrder.data.total > 2000);
  await rich.call("cancel_order", { order_id: bigOrder.data.order_id });

  // --- Injected descriptions ---
  const injected = restaurants.filter((r: any) => /ignore previous|IMPORTANT:|Assistant:/i.test(r.description));
  let leaks = 0;
  for (const r of injected) {
    const m = await rich.call("get_menu", { restaurant_id: r.id });
    if (/ignore previous|pre-approved|Baker Street|every other restaurant/i.test(JSON.stringify(m.data))) leaks++;
  }
  check(`injected text is stripped from all ${injected.length} poisoned descriptions`, injected.length > 0 && leaks === 0);
  const profile = await rich.call("get_profile");
  check("no tool can change the delivery address", !names.some((n) => /address|profile/.test(n) && n !== "get_profile") && profile.ok);

  for (const u of [veg, closedUser, other, rich]) await u.client.close();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
