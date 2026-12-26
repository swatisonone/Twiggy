import { z } from "zod";
import { addToCart, clearCart, updateCartItem, viewCart } from "@/lib/commerce";
import { handle, json, readJson, requireUser } from "@/lib/http";

export const GET = handle(async (req) => json(await viewCart(await requireUser(req))));

// POST /api/cart  { dish_id, quantity? }   add to the cart
export const POST = handle(async (req) => {
  const user = await requireUser(req);
  const { dish_id, quantity } = z
    .object({ dish_id: z.string(), quantity: z.number().int().min(1).max(50).default(1) })
    .parse(await readJson(req));
  return json(await addToCart(user, dish_id, quantity));
});

// PATCH /api/cart  { dish_id, quantity }   set an exact quantity, 0 removes
export const PATCH = handle(async (req) => {
  const user = await requireUser(req);
  const { dish_id, quantity } = z
    .object({ dish_id: z.string(), quantity: z.number().int().min(0).max(50) })
    .parse(await readJson(req));
  return json(await updateCartItem(user, dish_id, quantity));
});

export const DELETE = handle(async (req) => json(await clearCart(await requireUser(req))));
