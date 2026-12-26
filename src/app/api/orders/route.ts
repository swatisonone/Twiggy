import { z } from "zod";
import { listOrders, placeOrder } from "@/lib/commerce";
import { handle, json, readJson, requireUser } from "@/lib/http";

export const GET = handle(async (req) => json(await listOrders(await requireUser(req), 10)));

// POST /api/orders  { confirmation_id, reconfirm? }   place the previewed order
export const POST = handle(async (req) => {
  const user = await requireUser(req);
  const { confirmation_id, reconfirm } = z
    .object({ confirmation_id: z.string(), reconfirm: z.boolean().optional() })
    .parse(await readJson(req));
  return json(await placeOrder(user, confirmation_id, { reconfirm }), 201);
});
