import { revokeToken, tokenFromRequest } from "@/lib/auth";
import { handle, json, sessionCookie } from "@/lib/http";

export const POST = handle(async (req) => {
  const token = tokenFromRequest(req);
  if (token) await revokeToken(token);
  return json({ ok: true }, 200, { "set-cookie": sessionCookie(null) });
});
