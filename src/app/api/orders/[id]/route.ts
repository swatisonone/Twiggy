import { cancelOrder, trackOrder } from "@/lib/commerce";
import { handle, json, requireUser } from "@/lib/http";

type Ctx = { params: Promise<{ id: string }> };

// GET /api/orders/ORD-XXXX      track
export const GET = handle<Ctx>(async (req, { params }) => {
  const user = await requireUser(req);
  return json(await trackOrder(user, (await params).id));
});

// DELETE /api/orders/ORD-XXXX   cancel
export const DELETE = handle<Ctx>(async (req, { params }) => {
  const user = await requireUser(req);
  return json(await cancelOrder(user, (await params).id));
});
