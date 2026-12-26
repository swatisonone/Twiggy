import { ProfileInput, updateProfile } from "@/lib/auth";
import { handle, json, readJson, requireUser } from "@/lib/http";

export const GET = handle(async (req) => json({ user: await requireUser(req) }));

// PUT /api/me  { name, address, city, diet, allergens, budget }
export const PUT = handle(async (req) => {
  const user = await requireUser(req);
  const input = ProfileInput.parse(await readJson(req));
  return json({ user: await updateProfile(user.id, input) });
});
