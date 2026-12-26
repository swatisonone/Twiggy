import { SignupInput, createUser, issueToken } from "@/lib/auth";
import { handle, json, readJson, sessionCookie } from "@/lib/http";

// POST /api/auth/signup  { email, password, name?, address?, city, diet, allergens?, budget? }
export const POST = handle(async (req) => {
  const input = SignupInput.parse(await readJson(req));
  const user = await createUser(input);
  const token = await issueToken(user.id);
  return json({ user, token }, 201, { "set-cookie": sessionCookie(token) });
});
