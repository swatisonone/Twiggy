import { getMenu } from "@/lib/commerce";
import { handle, json, requireUser } from "@/lib/http";

// GET /api/restaurants/R001/menu
export const GET = handle<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const user = await requireUser(req);
  return json(await getMenu(user, (await params).id));
});
