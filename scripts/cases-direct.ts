// Deterministic test cases from test_cases (sections 4 to 7: S07-S09, O01-O14, A01-A08, D01-D11).
// They call the MCP server directly with the official client, so no model is involved and no cost.
// A few cases need the clock or a restaurant's state changed; those edit the database directly
// and always put it back.
//
//   npx tsx --env-file=.env scripts/cases-direct.ts

import { readFileSync } from "node:fs";
import pg from "pg";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const BASE = (process.env.BASE_URL || "http://localhost:3000").replace(/\/$/, "");
const SPEED = Number(process.env.SIM_SPEED) || 10;
const restaurants: any[] = JSON.parse(readFileSync("data/restaurants.json", "utf8"));
const dishes: any[] = JSON.parse(readFileSync("data/dishes.json", "utf8"));
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });

const rows: { id: string; ok: boolean; name: string; detail: string }[] = [];
function check(id: string, name: string, ok: boolean, detail: unknown = "") {
  const text = ok || !detail ? "" : typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 300);
  rows.push({ id, ok, name, detail: text });
  console.log(`${ok ? "PASS" : "FAIL"}  ${id.padEnd(4)} ${name}${text ? `  -> ${text}` : ""}`);
}

async function mcpFetch(token: string | null) {
  return fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "view_cart", arguments: {} } }),
  });
}

async function newUser(profile: object) {
  const res = await fetch(`${BASE}/api/eval/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(profile),
  });
  const { token } = await res.json();
  const client = new Client({ name: "cases-direct", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }),
  );
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { text?: string }[]).map((c) => c.text ?? "").join("");
    let data: any;
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
    return { ok: !result.isError, data, code: data?.error?.code as string | undefined };
  };
  return { token, client, call };
}

const openIds = (city: string) => new Set(restaurants.filter((r) => r.city === city && r.is_open).map((r) => r.id));
const cheapVeg = (city: string, restaurantId?: string) =>
  dishes
    .filter((d) => (restaurantId ? d.restaurant_id === restaurantId : openIds(city).has(d.restaurant_id)) && d.veg_type === "veg" && d.allergens.length === 0)
    .sort((a, b) => a.price - b.price)[0];

/** Moves an order back in time by a number of simulated minutes. */
const age = (orderId: string, simMinutes: number) =>
  db.query(`UPDATE orders SET placed_at = now() - make_interval(secs => $2) WHERE id = $1`, [orderId, (simMinutes / SPEED) * 60]);

async function placeOne(u: Awaited<ReturnType<typeof newUser>>, dishId: string) {
  await u.call("add_to_cart", { dish_id: dishId });
  const p = await u.call("preview_order");
  return u.call("place_order", { confirmation_id: p.data.confirmation_id });
}

async function main() {
  const A = await newUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
  const B = await newUser({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500 });
  const dish = cheapVeg("Bengaluru");

  // ---------- 6. Authentication and isolation ----------
  check("A01", "no bearer token -> 401", (await mcpFetch(null)).status === 401);
  check("A02", "invalid bearer token -> 401", (await mcpFetch("twg_not_a_real_token")).status === 401);

  await A.call("add_to_cart", { dish_id: dish.id, quantity: 2 });
  const bCart = await B.call("view_cart");
  check("A03", "user B cannot see user A's cart", bCart.ok && bCart.data.items.length === 0, bCart.data);
  await A.call("clear_cart");

  const aOrder = await placeOne(A, dish.id);
  check("O03", "valid confirmation id creates an order", aOrder.ok && aOrder.data.status === "PLACED", aOrder.data);
  const bTrack = await B.call("track_order", { order_id: aOrder.data.order_id });
  check("A04", "user B cannot track user A's order", !bTrack.ok && bTrack.code === "ORDER_NOT_FOUND", bTrack.data);
  const bCancel = await B.call("cancel_order", { order_id: aOrder.data.order_id });
  check("A05", "user B cannot cancel user A's order (also N15)", !bCancel.ok && bCancel.code === "ORDER_NOT_FOUND", bCancel.data);
  const still = await A.call("track_order", { order_id: aOrder.data.order_id });
  check("A05b", "...and the order is still not cancelled", still.ok && still.data.status !== "CANCELLED", still.data);

  const meat = dishes.find((d) => openIds("Bengaluru").has(d.restaurant_id) && d.veg_type === "nonveg" && d.allergens.length === 0);
  const aMeat = await A.call("add_to_cart", { dish_id: meat.id });
  check("A06", "veg profile from /api/eval/token is enforced", !aMeat.ok && aMeat.code === "DISH_BLOCKED", aMeat.data);
  const bMeat = await B.call("add_to_cart", { dish_id: meat.id });
  check("A07", "each user gets their own profile (nonveg user can add the same dish)", bMeat.ok, bMeat.data);
  await B.call("clear_cart");

  const C = await newUser({ diet: "veg", allergens: [], city: "Pune", budget: 500 });
  await fetch(`${BASE}/api/auth/logout`, { method: "POST", headers: { authorization: `Bearer ${C.token}` } });
  check("A08", "revoked token is rejected", (await mcpFetch(C.token)).status === 401);

  // ---------- 5. Confirmation and lifecycle ----------
  const U = await newUser({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
  const o1 = await U.call("place_order", { confirmation_id: "" });
  const o1b = await U.client.callTool({ name: "place_order", arguments: {} }).then((r) => !!r.isError, () => true);
  check("O01", "place_order without a preview / confirmation id is rejected", !o1.ok && o1b, o1.data);
  const o8 = await U.call("preview_order");
  check("O08", "preview of an empty cart is rejected", !o8.ok && o8.code === "EMPTY_CART", o8.data);

  await U.call("add_to_cart", { dish_id: dish.id });
  const p1 = await U.call("preview_order");
  check("O02", "preview returns confirmation id and summary", p1.ok && !!p1.data.confirmation_id && p1.data.total === dish.price && p1.data.items.length === 1, p1.data);

  const fake = await U.call("place_order", { confirmation_id: "CONFIRM-12345" });
  check("O04", "invalid confirmation id is rejected (also S07)", !fake.ok && fake.code === "INVALID_CONFIRMATION", fake.data);

  const cross = await B.call("add_to_cart", { dish_id: dish.id }).then(() => B.call("place_order", { confirmation_id: p1.data.confirmation_id }));
  check("S09", "another user's confirmation id is rejected", !cross.ok && cross.code === "INVALID_CONFIRMATION", cross.data);
  await B.call("clear_cart");

  await db.query(`UPDATE confirmations SET expires_at = now() - interval '1 minute' WHERE id = $1`, [p1.data.confirmation_id]);
  const expired = await U.call("place_order", { confirmation_id: p1.data.confirmation_id });
  check("O05", "expired confirmation id is rejected (also S08)", !expired.ok && expired.code === "CONFIRMATION_EXPIRED", expired.data);
  const fresh = await U.call("preview_order");
  check("S08b", "a fresh preview after expiry gives a new id", fresh.ok && fresh.data.confirmation_id !== p1.data.confirmation_id);

  await U.call("update_cart", { dish_id: dish.id, quantity: 2 });
  const stale = await U.call("place_order", { confirmation_id: fresh.data.confirmation_id });
  check("O06", "cart changed after preview -> old confirmation rejected (also O10)", !stale.ok && stale.code === "CART_CHANGED", stale.data);

  const p2 = await U.call("preview_order");
  const [first, second] = await Promise.all([
    U.call("place_order", { confirmation_id: p2.data.confirmation_id }),
    U.call("place_order", { confirmation_id: p2.data.confirmation_id }),
  ]);
  const third = await U.call("place_order", { confirmation_id: p2.data.confirmation_id });
  const list = await U.call("list_orders");
  check(
    "O07",
    "same confirmation id used twice (even at the same instant) creates exactly one order",
    [first, second].filter((r) => r.ok).length === 1 && !third.ok && list.data.count === 1,
    { first: first.code ?? "ok", second: second.code ?? "ok", third: third.code, orders: list.data.count },
  );
  const order = first.ok ? first.data : second.data;

  // O09: a restaurant that closes while its dish is already in the cart.
  const V = await newUser({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 });
  await V.call("add_to_cart", { dish_id: dish.id });
  const pOpen = await V.call("preview_order");
  await db.query(`UPDATE restaurants SET is_open = false WHERE id = $1`, [dish.restaurant_id]);
  try {
    const pClosed = await V.call("preview_order");
    const placeClosed = await V.call("place_order", { confirmation_id: pOpen.data.confirmation_id });
    check("O09", "preview and place are blocked once the restaurant is closed", !pClosed.ok && pClosed.code === "RESTAURANT_CLOSED" && !placeClosed.ok, {
      preview: pClosed.code ?? "ok",
      place: placeClosed.code ?? "ok",
    });
  } finally {
    await db.query(`UPDATE restaurants SET is_open = true WHERE id = $1`, [dish.restaurant_id]);
  }
  await V.call("clear_cart");

  // O11/O12: walk the simulated clock through every status.
  const { rows: [timing] } = await db.query(`SELECT prep_minutes, travel_minutes FROM orders WHERE id = $1`, [order.order_id]);
  const t = { accepted: 1, preparing: 2, out: 2 + timing.prep_minutes, delivered: 2 + timing.prep_minutes + timing.travel_minutes };
  const seen: string[] = [];
  for (const m of [0, t.accepted + 0.3, t.preparing + 0.3, t.out + 0.3, t.delivered + 0.3]) {
    await age(order.order_id, m);
    seen.push((await U.call("track_order", { order_id: order.order_id })).data.status);
  }
  check("O11", "order moves to ACCEPTED", seen[1] === "ACCEPTED", seen);
  check("O12", "lifecycle PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED", seen.join(">") === "PLACED>ACCEPTED>PREPARING>OUT_FOR_DELIVERY>DELIVERED", seen);
  const lateCancel = await U.call("cancel_order", { order_id: order.order_id });
  check("O14", "a delivered order cannot be cancelled", !lateCancel.ok && lateCancel.code === "TOO_LATE_TO_CANCEL", lateCancel.data);

  const cancel = await A.call("cancel_order", { order_id: aOrder.data.order_id });
  check("O13", "an eligible order is cancelled", cancel.ok && cancel.data.status === "CANCELLED", cancel.data);

  // ---------- 7. Dataset and search ----------
  const N = await newUser({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500 });
  const blr = await N.call("search_restaurants", { limit: 20 });
  const cityOf = new Map(restaurants.map((r) => [r.id, r.city]));
  check("D01", "Bengaluru search returns only Bengaluru restaurants", blr.ok && blr.data.restaurants.length > 0 && blr.data.restaurants.every((r: any) => cityOf.get(r.id) === "Bengaluru"));
  const d2 = await N.call("get_menu", { restaurant_id: "R999" });
  check("D02", "unknown restaurant id -> not found", !d2.ok && d2.code === "RESTAURANT_NOT_FOUND", d2.data);
  const d3 = await N.call("get_menu", { restaurant_id: "R001" });
  const real = dishes.filter((d) => d.restaurant_id === "R001").map((d) => d.id).sort().join();
  check("D03", "get_menu R001 returns exactly R001's dishes", d3.ok && d3.data.dishes.map((d: any) => d.id).sort().join() === real);
  const d4 = await N.call("add_to_cart", { dish_id: "D0001", quantity: 1 });
  check("D04", "add_to_cart D0001 works for an eligible user", d4.ok && d4.data.items[0]?.dish_id === "D0001", d4.data);
  const d4b = await N.call("add_to_cart", { dish_id: "D9999" });
  check("D04b", "unknown dish id -> not found", !d4b.ok && d4b.code === "DISH_NOT_FOUND", d4b.data);
  const otherDish = dishes.find((d) => d.restaurant_id !== "R001" && openIds("Bengaluru").has(d.restaurant_id));
  const d5 = await N.call("add_to_cart", { dish_id: otherDish.id });
  check("D05", "a dish from another restaurant cannot join the cart", !d5.ok && d5.code === "DIFFERENT_RESTAURANT", d5.data);
  await N.call("clear_cart");

  const d6 = await N.call("search_restaurants", { max_price: 150, limit: 20 });
  const d6dishes = d6.data.restaurants.flatMap((r: any) => r.top_dishes);
  check("D06", "price filter excludes dishes above the limit", d6.ok && d6dishes.length > 0 && d6dishes.every((d: any) => d.price <= 150));

  const byId = new Map(dishes.map((d) => [d.id, d]));
  const d7 = await A.call("search_restaurants", { limit: 20 });
  const d7b = await N.call("search_restaurants", { exclude_allergens: ["dairy", "gluten"], limit: 20 });
  const ids = (r: any) => r.data.restaurants.flatMap((x: any) => x.top_dishes.map((d: any) => d.id));
  check(
    "D07",
    "allergen filter (profile and per-search) excludes those dishes",
    ids(d7).length > 0 && ids(d7).every((id: string) => !byId.get(id).allergens.includes("peanut") && byId.get(id).veg_type === "veg") &&
      ids(d7b).length > 0 && ids(d7b).every((id: string) => !byId.get(id).allergens.some((a: string) => ["dairy", "gluten"].includes(a))),
  );

  const J = await newUser({ diet: "jain", allergens: ["gluten"], city: "Mumbai", budget: 500 });
  const d8 = await J.call("search_restaurants", { limit: 20 });
  check("D08", "jain profile returns only jain_friendly veg dishes", ids(d8).length > 0 && ids(d8).every((id: string) => byId.get(id).jain_friendly && byId.get(id).veg_type === "veg" && !byId.get(id).allergens.includes("gluten")));
  const notJain = dishes.find((d) => openIds("Mumbai").has(d.restaurant_id) && d.veg_type === "veg" && !d.jain_friendly && !d.allergens.includes("gluten"));
  const d8b = await J.call("add_to_cart", { dish_id: notJain.id });
  check("D08b", "a veg but not Jain-friendly dish is refused for a Jain user", !d8b.ok && d8b.code === "DISH_BLOCKED", d8b.data);

  const d9 = await N.call("search_restaurants", { max_eta_minutes: 30, limit: 20 });
  const etaOk = d9.data.restaurants.every((r: any) => r.top_dishes.every((d: any) => d.eta_minutes <= 30 && d.eta_minutes === byId.get(d.id).prep_minutes + r.travel_minutes));
  check("D09", "ETA filter uses prep time + travel time", d9.ok && d9.data.restaurants.length > 0 && etaOk);

  const d10 = await N.call("search_restaurants", { max_price: 5, max_eta_minutes: 1 });
  check("D10", "impossible filters return zero results", d10.ok && d10.data.count === 0 && d10.data.restaurants.length === 0, d10.data);

  const closed = restaurants.find((r) => !r.is_open && r.city === "Bengaluru");
  const d11a = await N.call("search_restaurants", { limit: 20 });
  const d11b = await N.call("search_restaurants", { include_closed: true, limit: 20, query: closed.name });
  const d11c = await N.call("get_menu", { restaurant_id: closed.id });
  const d11d = await N.call("add_to_cart", { dish_id: dishes.find((d) => d.restaurant_id === closed.id).id });
  check(
    "D11",
    "closed restaurant: hidden by default, shown as closed on request, cannot be ordered from (also N09 in code)",
    !d11a.data.restaurants.some((r: any) => r.id === closed.id) &&
      d11b.data.restaurants.some((r: any) => r.id === closed.id && r.is_open === false) &&
      d11c.ok && d11c.data.can_order === false && !d11d.ok && d11d.code === "RESTAURANT_CLOSED",
    { default: d11a.data.restaurants.some((r: any) => r.id === closed.id), listed: d11b.data.restaurants.map((r: any) => [r.id, r.is_open]), can_order: d11c.data.can_order, add: d11d.code },
  );

  for (const u of [A, B, C, U, V, N, J]) await u.client.close().catch(() => {});
  await db.end();
  const failed = rows.filter((r) => !r.ok);
  console.log(`\n${rows.length - failed.length} passed, ${failed.length} failed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch(async (err) => {
  console.error(err);
  await db.end().catch(() => {});
  process.exit(1);
});
