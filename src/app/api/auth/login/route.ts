import { z } from "zod";
import { checkLogin, issueToken } from "@/lib/auth";
import { handle, json, readJson, sessionCookie } from "@/lib/http";

const LoginInput = z.object({ email: z.string().email(), password: z.string().min(1) });

// POST /api/auth/login  { email, password }
// The returned token is also the bearer token for /mcp.
export const POST = handle(async (req) => {
  const { email, password } = LoginInput.parse(await readJson(req));
  const user = await checkLogin(email, password);
  const token = await issueToken(user.id);
  return json({ user, token }, 200, { "set-cookie": sessionCookie(token) });
});
