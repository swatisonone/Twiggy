import { z } from "zod";
import { searchRestaurants } from "@/lib/commerce";
import { handle, json, requireUser } from "@/lib/http";

const bool = z.enum(["true", "false"]).transform((v) => v === "true");
const Query = z.object({
  city: z.string().optional(),
  cuisine: z.string().optional(),
  query: z.string().optional(),
  veg_only: bool.optional(),
  include_closed: bool.optional(),
  max_price: z.coerce.number().positive().optional(),
  min_rating: z.coerce.number().min(0).max(5).optional(),
  max_eta_minutes: z.coerce.number().positive().optional(),
  min_spice: z.coerce.number().int().min(0).max(5).optional(),
  max_spice: z.coerce.number().int().min(0).max(5).optional(),
  sort_by: z.enum(["rating", "eta", "price"]).optional(),
  limit: z.coerce.number().int().min(1).max(20).optional(),
});

// GET /api/restaurants?cuisine=Chinese&veg_only=true&max_price=300&min_rating=4&max_eta_minutes=40
export const GET = handle(async (req) => {
  const user = await requireUser(req);
  const filters = Query.parse(Object.fromEntries(new URL(req.url).searchParams));
  return json(await searchRestaurants(user, filters));
});
