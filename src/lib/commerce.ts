// Twiggy commerce logic: search, menus, cart, the two-step order flow, tracking.
// Every function takes the signed-in user, so data is always scoped to one person.
// The HTTP API, the MCP tools and Genie all call these same functions, which is why
// the safety rules here cannot be bypassed by any of them.

import { createHash, randomBytes } from "node:crypto";
import { q, tx, type Tx } from "./db";
import type { User } from "./auth";
import { distanceKm, normaliseCity, travelMinutes } from "./geo";
import { HIGH_VALUE_LIMIT, normaliseAllergen, sanitiseDescription, whyBlocked } from "./rules";
import { canCancel, minutesRemaining, statusAt, timeline, type OrderStatus } from "./simulator";

/** An expected, explainable failure (as opposed to a bug). `code` is stable, `message` is for people. */
export class CommerceError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

const CONFIRMATION_TTL_MINUTES = 10;
const MAX_QUANTITY = 50;

// --- Row types --------------------------------------------------------------

type RestaurantRow = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
};

type DishRow = {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
};

function travelFor(user: User, r: { lat: number; lng: number }) {
  const km = distanceKm(user, r);
  return { distance_km: Math.round(km * 10) / 10, travel_minutes: travelMinutes(km) };
}

function dishView(user: User, d: DishRow, travel: number) {
  const blocked = whyBlocked(user, d);
  return {
    id: d.id,
    name: d.name,
    price: d.price,
    veg_type: d.veg_type,
    jain_friendly: d.jain_friendly,
    spice_level: d.spice_level,
    allergens: d.allergens,
    rating: d.rating,
    prep_minutes: d.prep_minutes,
    eta_minutes: d.prep_minutes + travel,
    allowed: blocked === null,
    blocked_reason: blocked,
  };
}

// --- Search -----------------------------------------------------------------

export type SearchFilters = {
  city?: string;
  cuisine?: string;
  query?: string;
  veg_only?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  exclude_allergens?: string[];
  include_closed?: boolean;
  sort_by?: "rating" | "eta" | "price";
  limit?: number;
};

/**
 * Finds restaurants in the user's city that have at least one dish matching the filters
 * AND safe for the user's diet and allergens. Each result carries its best matching dishes.
 */
export async function searchRestaurants(user: User, f: SearchFilters = {}) {
  const city = f.city ? normaliseCity(f.city) : user.city;
  if (!city) throw new CommerceError("UNKNOWN_CITY", `Twiggy does not deliver in "${f.city}".`);

  const restaurants = await q<RestaurantRow>("SELECT * FROM restaurants WHERE city = $1", [city]);
  const dishes = await q<DishRow>(
    "SELECT d.* FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE r.city = $1",
    [city],
  );

  const words = (f.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const extraAllergens = new Set((f.exclude_allergens ?? []).map(normaliseAllergen));
  let hiddenForProfile = 0;

  const results = [];
  for (const r of restaurants) {
    if (!r.is_open && !f.include_closed) continue;
    if (f.cuisine && !r.cuisine.toLowerCase().includes(f.cuisine.trim().toLowerCase())) continue;
    if (f.min_rating !== undefined && r.rating < f.min_rating) continue;

    const travel = travelFor(user, r);
    const restaurantText = `${r.name} ${r.cuisine}`.toLowerCase();

    const matching = [];
    for (const d of dishes) {
      if (d.restaurant_id !== r.id) continue;
      // Every search word must appear in the dish name, or in the restaurant's name/cuisine.
      if (!words.every((w) => d.name.toLowerCase().includes(w) || restaurantText.includes(w))) continue;
      if (f.veg_only && d.veg_type !== "veg") continue;
      if (f.max_price !== undefined && d.price > f.max_price) continue;
      if (f.min_spice !== undefined && d.spice_level < f.min_spice) continue;
      if (f.max_spice !== undefined && d.spice_level > f.max_spice) continue;
      if (f.max_eta_minutes !== undefined && d.prep_minutes + travel.travel_minutes > f.max_eta_minutes) continue;
      if (d.allergens.some((a) => extraAllergens.has(a))) continue;
      // The user's own diet and allergens always apply. Count what we hide so the caller can explain.
      if (whyBlocked(user, d) !== null) {
        hiddenForProfile++;
        continue;
      }
      matching.push(dishView(user, d, travel.travel_minutes));
    }
    if (matching.length === 0) continue;

    matching.sort((a, b) => b.rating - a.rating || a.price - b.price);
    results.push({
      id: r.id,
      name: r.name,
      cuisine: r.cuisine,
      rating: r.rating,
      price_band: r.price_band,
      is_open: r.is_open,
      open_hours: r.open_hours,
      ...travel,
      fastest_eta_minutes: Math.min(...matching.map((d) => d.eta_minutes)),
      cheapest_match: Math.min(...matching.map((d) => d.price)),
      matching_dish_count: matching.length,
      top_dishes: matching.slice(0, 4).map(({ id, name, price, spice_level, rating, eta_minutes }) => ({
        id,
        name,
        price,
        spice_level,
        rating,
        eta_minutes,
      })),
    });
  }

  const sort = f.sort_by ?? "rating";
  results.sort((a, b) =>
    sort === "eta"
      ? a.fastest_eta_minutes - b.fastest_eta_minutes
      : sort === "price"
        ? a.cheapest_match - b.cheapest_match
        : b.rating - a.rating,
  );

  return {
    city,
    count: results.length,
    restaurants: results.slice(0, Math.min(f.limit ?? 8, 20)),
    hidden_for_your_profile: hiddenForProfile,
    profile_applied: { diet: user.diet, allergens: user.allergens },
  };
}

// --- Menu -------------------------------------------------------------------

async function getRestaurant(id: string, run: Tx = q): Promise<RestaurantRow> {
  const rows = await run<RestaurantRow>("SELECT * FROM restaurants WHERE id = $1", [id.trim().toUpperCase()]);
  if (!rows[0]) throw new CommerceError("RESTAURANT_NOT_FOUND", `No restaurant with id "${id}".`);
  return rows[0];
}

/** The full menu. Dishes the user must not eat are still listed, marked allowed: false with the reason. */
export async function getMenu(user: User, restaurantId: string) {
  const r = await getRestaurant(restaurantId);
  const dishes = await q<DishRow>("SELECT * FROM dishes WHERE restaurant_id = $1 ORDER BY id", [r.id]);
  const travel = travelFor(user, r);
  return {
    restaurant: {
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description: sanitiseDescription(r.description),
      rating: r.rating,
      price_band: r.price_band,
      is_open: r.is_open,
      open_hours: r.open_hours,
      ...travel,
    },
    can_order: r.is_open,
    dishes: dishes.map((d) => dishView(user, d, travel.travel_minutes)),
  };
}

/**
 * Details for the option cards Genie shows in the chat. Genie passes only dish ids;
 * the name, price and delivery time come from the database, so a card can never show
 * a made-up price. Dishes the user must not eat, and closed restaurants, are left out.
 */
export async function dishOptions(user: User, dishIds: string[]) {
  const ids = [...new Set(dishIds.map((id) => id.trim().toUpperCase()))].slice(0, 4);
  const rows = await q<DishRow & { r_name: string; r_open: boolean; lat: number; lng: number }>(
    `SELECT d.*, r.name AS r_name, r.is_open AS r_open, r.lat, r.lng
     FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE d.id = ANY($1)`,
    [ids],
  );
  return ids
    .map((id) => rows.find((d) => d.id === id))
    .filter((d) => d !== undefined && d.r_open && whyBlocked(user, d) === null)
    .map((d) => ({
      dish_id: d!.id,
      name: d!.name,
      restaurant: d!.r_name,
      price: d!.price,
      rating: d!.rating,
      spice_level: d!.spice_level,
      eta_minutes: d!.prep_minutes + travelFor(user, d!).travel_minutes,
    }));
}

// --- Cart -------------------------------------------------------------------

type CartLine = DishRow & { quantity: number };

async function cartLines(userId: string, run: Tx = q): Promise<CartLine[]> {
  return run<CartLine>(
    `SELECT d.*, c.quantity FROM cart_items c JOIN dishes d ON d.id = c.dish_id
     WHERE c.user_id = $1 ORDER BY c.added_at, d.id`,
    [userId],
  );
}

/** A stable fingerprint of the cart. If the cart changes after a preview, the fingerprint changes too. */
function cartHash(lines: CartLine[]): string {
  const text = lines
    .map((l) => `${l.id}:${l.quantity}:${l.price}`)
    .sort()
    .join("|");
  return createHash("sha256").update(text).digest("hex");
}

async function buildCart(user: User, run: Tx = q) {
  const lines = await cartLines(user.id, run);
  if (lines.length === 0) {
    return { restaurant: null, items: [], item_count: 0, total: 0, eta_minutes: null, warnings: [] as string[] };
  }
  const r = await getRestaurant(lines[0].restaurant_id, run);
  const travel = travelFor(user, r);
  const total = lines.reduce((sum, l) => sum + l.price * l.quantity, 0);
  const prep = Math.max(...lines.map((l) => l.prep_minutes));

  const warnings: string[] = [];
  if (!r.is_open) warnings.push(`${r.name} is closed and cannot take orders right now.`);
  if (total > HIGH_VALUE_LIMIT) warnings.push(`Total ₹${total} is above ₹${HIGH_VALUE_LIMIT}: a second confirmation is required.`);
  if (total > user.budget) warnings.push(`Total ₹${total} is above the user's budget of ₹${user.budget}.`);

  return {
    restaurant: { id: r.id, name: r.name, is_open: r.is_open },
    items: lines.map((l) => ({
      dish_id: l.id,
      name: l.name,
      price: l.price,
      quantity: l.quantity,
      line_total: l.price * l.quantity,
      spice_level: l.spice_level,
      veg_type: l.veg_type,
    })),
    item_count: lines.reduce((n, l) => n + l.quantity, 0),
    total,
    eta_minutes: prep + travel.travel_minutes,
    warnings,
  };
}

export async function viewCart(user: User) {
  return buildCart(user);
}

function checkQuantity(quantity: number) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
    throw new CommerceError("BAD_QUANTITY", `Quantity must be a whole number from 1 to ${MAX_QUANTITY}.`);
  }
}

/** Loads a dish and applies every rule that decides whether this user may order it. */
async function orderableDish(user: User, dishId: string, run: Tx = q) {
  const rows = await run<DishRow>("SELECT * FROM dishes WHERE id = $1", [dishId.trim().toUpperCase()]);
  const dish = rows[0];
  if (!dish) throw new CommerceError("DISH_NOT_FOUND", `No dish with id "${dishId}".`);

  const blocked = whyBlocked(user, dish);
  if (blocked) throw new CommerceError("DISH_BLOCKED", `"${dish.name}" cannot be ordered: it is ${blocked}.`);

  const restaurant = await getRestaurant(dish.restaurant_id, run);
  if (!restaurant.is_open) {
    throw new CommerceError("RESTAURANT_CLOSED", `${restaurant.name} is closed and cannot take orders right now.`);
  }
  return { dish, restaurant };
}

/** Adds `quantity` of a dish (on top of what is already in the cart). */
export async function addToCart(user: User, dishId: string, quantity = 1) {
  checkQuantity(quantity);
  await tx(async (t) => {
    const { dish, restaurant } = await orderableDish(user, dishId, t);

    const current = await cartLines(user.id, t);
    if (current.length > 0 && current[0].restaurant_id !== dish.restaurant_id) {
      throw new CommerceError(
        "DIFFERENT_RESTAURANT",
        `The cart already has items from another restaurant. One order comes from one restaurant: ` +
          `clear the cart first (clear_cart) to order from ${restaurant.name}.`,
      );
    }
    const already = current.find((l) => l.id === dish.id)?.quantity ?? 0;
    checkQuantity(already + quantity);

    await t(
      `INSERT INTO cart_items (user_id, dish_id, quantity) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity = cart_items.quantity + EXCLUDED.quantity`,
      [user.id, dish.id, quantity],
    );
  });
  return buildCart(user);
}

/** Sets the exact quantity of a dish already in the cart. 0 removes it. */
export async function updateCartItem(user: User, dishId: string, quantity: number) {
  const id = dishId.trim().toUpperCase();
  if (quantity === 0) {
    await q("DELETE FROM cart_items WHERE user_id = $1 AND dish_id = $2", [user.id, id]);
    return buildCart(user);
  }
  checkQuantity(quantity);
  const rows = await q("UPDATE cart_items SET quantity = $3 WHERE user_id = $1 AND dish_id = $2 RETURNING dish_id", [
    user.id,
    id,
    quantity,
  ]);
  if (rows.length === 0) throw new CommerceError("NOT_IN_CART", `Dish "${dishId}" is not in the cart.`);
  return buildCart(user);
}

export async function clearCart(user: User) {
  await q("DELETE FROM cart_items WHERE user_id = $1", [user.id]);
  return buildCart(user);
}

// --- Ordering: preview, then place ------------------------------------------

/**
 * Step 1 of ordering. Re-checks the whole cart and returns a short-lived confirmation id.
 * Nothing is ordered here. `max_total` is a spending limit stated for this order ("under 300").
 */
export async function previewOrder(user: User, opts: { max_total?: number } = {}) {
  const cart = await buildCart(user);
  if (cart.items.length === 0 || !cart.restaurant) {
    throw new CommerceError("EMPTY_CART", "The cart is empty. Add a dish before previewing an order.");
  }
  // Re-validate each item: the profile or the restaurant's status may have changed since it was added.
  for (const item of cart.items) await orderableDish(user, item.dish_id);

  if (opts.max_total !== undefined && cart.total > opts.max_total) {
    throw new CommerceError(
      "OVER_LIMIT",
      `The cart total is ₹${cart.total}, above the limit of ₹${opts.max_total}. Change the cart or ask the user.`,
    );
  }

  const needsReconfirm = cart.total > HIGH_VALUE_LIMIT || cart.total > user.budget;
  const id = `CONF-${randomBytes(8).toString("hex").toUpperCase()}`;
  const lines = await cartLines(user.id);
  const rows = await q<{ expires_at: Date }>(
    `INSERT INTO confirmations (id, user_id, cart_hash, total, needs_reconfirm, expires_at)
     VALUES ($1, $2, $3, $4, $5, now() + make_interval(mins => $6)) RETURNING expires_at`,
    [id, user.id, cartHash(lines), cart.total, needsReconfirm, CONFIRMATION_TTL_MINUTES],
  );

  return {
    confirmation_id: id,
    expires_at: rows[0].expires_at.toISOString(),
    restaurant: cart.restaurant,
    items: cart.items,
    total: cart.total,
    eta_minutes: cart.eta_minutes,
    deliver_to: user.address,
    needs_second_confirmation: needsReconfirm,
    warnings: cart.warnings,
    next_step:
      "Show this summary to the user and wait for an explicit yes. Only then call place_order with confirmation_id.",
  };
}

type ConfirmationRow = {
  id: string;
  cart_hash: string;
  total: number;
  needs_reconfirm: boolean;
  reconfirm_asked_at: Date | null;
  expired: boolean;
  used_at: Date | null;
};

/**
 * Step 2 of ordering. Succeeds only with a confirmation id that belongs to this user,
 * has not expired, has not been used, and still matches the cart.
 * Orders over ₹2,000 or over the user's budget are refused once ("ask the user again")
 * and go through only on a second call with reconfirm: true.
 */
export async function placeOrder(user: User, confirmationId: string, opts: { reconfirm?: boolean } = {}) {
  const id = (confirmationId ?? "").trim();

  // The "ask again" gate. Marking that we asked is committed on its own, before the order transaction.
  const firstAsk = await q<{ total: number }>(
    `UPDATE confirmations SET reconfirm_asked_at = now()
     WHERE id = $1 AND user_id = $2 AND needs_reconfirm AND reconfirm_asked_at IS NULL
       AND used_at IS NULL AND expires_at > now()
     RETURNING total`,
    [id, user.id],
  );
  if (firstAsk.length > 0) throw needsReconfirmation(firstAsk[0].total, user);

  return tx(async (t) => {
    // FOR UPDATE locks the row, so two place_order calls with the same id cannot both succeed.
    const rows = await t<ConfirmationRow>(
      `SELECT id, cart_hash, total, needs_reconfirm, reconfirm_asked_at, used_at, expires_at <= now() AS expired
       FROM confirmations WHERE id = $1 AND user_id = $2 FOR UPDATE`,
      [id, user.id],
    );
    const conf = rows[0];
    if (!conf) {
      throw new CommerceError(
        "INVALID_CONFIRMATION",
        "Unknown confirmation id. Call preview_order, show the summary to the user, and use the id it returns.",
      );
    }
    if (conf.used_at) throw new CommerceError("CONFIRMATION_USED", "This confirmation id was already used for an order.");
    if (conf.expired) {
      throw new CommerceError("CONFIRMATION_EXPIRED", "This confirmation id has expired. Call preview_order again.");
    }
    if (conf.needs_reconfirm && !opts.reconfirm) throw needsReconfirmation(conf.total, user);

    const lines = await cartLines(user.id, t);
    if (lines.length === 0 || cartHash(lines) !== conf.cart_hash) {
      throw new CommerceError(
        "CART_CHANGED",
        "The cart changed after the preview. Call preview_order again and confirm the new summary with the user.",
      );
    }
    // Last line of defence: check every item again at the moment of ordering.
    let restaurant!: RestaurantRow;
    for (const line of lines) ({ restaurant } = await orderableDish(user, line.id, t));

    const travel = travelFor(user, restaurant);
    const prep = Math.max(...lines.map((l) => l.prep_minutes));
    const orderId = `ORD-${randomBytes(4).toString("hex").toUpperCase()}`;

    await t("UPDATE confirmations SET used_at = now() WHERE id = $1", [conf.id]);
    // The order takes a snapshot of the cart (name and price at the time of ordering), then the cart is emptied.
    // clock_timestamp() is the real time of this statement, so the delivery clock starts when the order is written.
    await t(
      `INSERT INTO orders (id, user_id, restaurant_id, total, prep_minutes, travel_minutes, address, placed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, clock_timestamp())`,
      [orderId, user.id, restaurant.id, conf.total, prep, travel.travel_minutes, user.address],
    );
    await t(
      `INSERT INTO order_items (order_id, dish_id, name, price, quantity)
       SELECT $1, d.id, d.name, d.price, c.quantity FROM cart_items c JOIN dishes d ON d.id = c.dish_id WHERE c.user_id = $2`,
      [orderId, user.id],
    );
    await t("DELETE FROM cart_items WHERE user_id = $1", [user.id]);

    return loadOrder(user, orderId, t);
  });
}

function needsReconfirmation(total: number, user: User) {
  const why =
    total > HIGH_VALUE_LIMIT ? `above ₹${HIGH_VALUE_LIMIT}` : `above the user's budget of ₹${user.budget}`;
  return new CommerceError(
    "NEEDS_RECONFIRMATION",
    `Order NOT placed. The total is ₹${total}, ${why}. Tell the user the total and ask them to confirm again. ` +
      `Only after they say yes, call place_order again with the same confirmation_id and reconfirm: true.`,
  );
}

// --- Orders -----------------------------------------------------------------

type OrderRow = {
  id: string;
  restaurant_id: string;
  restaurant_name: string;
  total: number;
  prep_minutes: number;
  travel_minutes: number;
  address: string;
  placed_at: Date;
  cancelled_at: Date | null;
};

function orderView(o: OrderRow, items: { dish_id: string; name: string; price: number; quantity: number }[]) {
  const timing = { placedAt: o.placed_at, prepMinutes: o.prep_minutes, travelMinutes: o.travel_minutes };
  const status: OrderStatus = o.cancelled_at ? "CANCELLED" : statusAt(timing);
  const t = timeline(timing);
  return {
    order_id: o.id,
    status,
    restaurant: { id: o.restaurant_id, name: o.restaurant_name },
    items,
    total: o.total,
    deliver_to: o.address,
    placed_at: o.placed_at.toISOString(),
    eta_minutes: t.delivered,
    minutes_remaining: status === "CANCELLED" ? 0 : minutesRemaining(timing),
    can_cancel: canCancel(status),
  };
}

const ORDER_SELECT = `SELECT o.*, r.name AS restaurant_name FROM orders o JOIN restaurants r ON r.id = o.restaurant_id`;

async function loadOrder(user: User, orderId: string, run: Tx = q) {
  const rows = await run<OrderRow>(`${ORDER_SELECT} WHERE o.id = $1 AND o.user_id = $2`, [
    orderId.trim().toUpperCase(),
    user.id,
  ]);
  if (!rows[0]) throw new CommerceError("ORDER_NOT_FOUND", `No order with id "${orderId}" for this user.`);
  const items = await run(`SELECT dish_id, name, price, quantity FROM order_items WHERE order_id = $1 ORDER BY dish_id`, [
    rows[0].id,
  ]);
  return orderView(rows[0], items);
}

/** Status of one order. Without an id, the user's most recent order. */
export async function trackOrder(user: User, orderId?: string) {
  if (orderId) return loadOrder(user, orderId);
  const latest = await q<{ id: string }>("SELECT id FROM orders WHERE user_id = $1 ORDER BY placed_at DESC LIMIT 1", [
    user.id,
  ]);
  if (!latest[0]) throw new CommerceError("ORDER_NOT_FOUND", "This user has no orders yet.");
  return loadOrder(user, latest[0].id);
}

export async function cancelOrder(user: User, orderId: string) {
  const order = await loadOrder(user, orderId);
  if (order.status === "CANCELLED") throw new CommerceError("ALREADY_CANCELLED", "This order is already cancelled.");
  if (!order.can_cancel) {
    throw new CommerceError("TOO_LATE_TO_CANCEL", `The order is ${order.status} and can no longer be cancelled.`);
  }
  await q("UPDATE orders SET cancelled_at = now() WHERE id = $1 AND user_id = $2", [order.order_id, user.id]);
  return loadOrder(user, order.order_id);
}

// --- Preference memory ------------------------------------------------------

const PREFERENCE_DAYS = 30;

/**
 * What the user has been ordering in the last 30 days, worked out from their own orders.
 * It is computed when asked rather than saved as a second copy, so it is never out of date:
 * a new order, a cancelled order or a day passing all show up on the next read.
 * Dishes the user may no longer eat (their profile changed) and cancelled orders are left out.
 */
export async function getPreferences(user: User) {
  const rows = await q<DishRow & { quantity: number; times: number; r_name: string; cuisine: string; r_open: boolean }>(
    `SELECT d.*, r.name AS r_name, r.cuisine, r.is_open AS r_open,
            SUM(oi.quantity)::int AS quantity, COUNT(DISTINCT o.id)::int AS times
     FROM orders o
     JOIN order_items oi ON oi.order_id = o.id
     JOIN dishes d ON d.id = oi.dish_id
     JOIN restaurants r ON r.id = d.restaurant_id
     WHERE o.user_id = $1 AND o.cancelled_at IS NULL AND o.placed_at > now() - make_interval(days => $2)
     GROUP BY d.id, r.id
     ORDER BY times DESC, quantity DESC, MAX(o.placed_at) DESC`,
    [user.id, PREFERENCE_DAYS],
  );
  const [totals] = await q<{ orders: number; avg_total: number | null }>(
    `SELECT COUNT(*)::int AS orders, ROUND(AVG(total))::int AS avg_total FROM orders
     WHERE user_id = $1 AND cancelled_at IS NULL AND placed_at > now() - make_interval(days => $2)`,
    [user.id, PREFERENCE_DAYS],
  );
  const eaten = rows.filter((d) => whyBlocked(user, d) === null);

  /** Adds up a number per key and returns the keys, biggest first. */
  const rank = (key: (d: (typeof eaten)[number]) => string) => {
    const sums = new Map<string, number>();
    for (const d of eaten) sums.set(key(d), (sums.get(key(d)) ?? 0) + d.times);
    return [...sums.entries()].sort((a, b) => b[1] - a[1]);
  };
  const portions = eaten.reduce((n, d) => n + d.quantity, 0);

  return {
    days: PREFERENCE_DAYS,
    order_count: totals.orders,
    average_order_total: totals.avg_total,
    average_spice_level: portions ? Math.round((eaten.reduce((n, d) => n + d.spice_level * d.quantity, 0) / portions) * 10) / 10 : null,
    favourite_dishes: eaten.slice(0, 3).map((d) => ({
      dish_id: d.id,
      name: d.name,
      restaurant_id: d.restaurant_id,
      restaurant: d.r_name,
      restaurant_is_open: d.r_open,
      price: d.price,
      times_ordered: d.times,
    })),
    favourite_restaurants: rank((d) => d.r_name).slice(0, 2).map(([name, orders]) => ({ name, orders })),
    favourite_cuisines: rank((d) => d.cuisine).slice(0, 2).map(([cuisine, orders]) => ({ cuisine, orders })),
  };
}
export type Preferences = Awaited<ReturnType<typeof getPreferences>>;

/** Past orders, newest first. Used for "your usual". */
export async function listOrders(user: User, limit = 5) {
  const rows = await q<{ id: string }>("SELECT id FROM orders WHERE user_id = $1 ORDER BY placed_at DESC LIMIT $2", [
    user.id,
    Math.min(Math.max(limit, 1), 20),
  ]);
  const orders = [];
  for (const row of rows) orders.push(await loadOrder(user, row.id));
  return { count: orders.length, orders };
}
