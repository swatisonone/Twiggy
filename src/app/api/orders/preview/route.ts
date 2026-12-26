import { z } from "zod";
import { previewOrder } from "@/lib/commerce";
import { handle, json, requireUser } from "@/lib/http";

// POST /api/orders/preview  { max_total? }  -> summary + confirmation_id
export const POST = handle(async (req) => {
  const user = await requireUser(req);
  const body = z.object({ max_total: z.number().positive().optional() }).parse(await req.json().catch(() => ({})));
  return json(await previewOrder(user, body));
});
