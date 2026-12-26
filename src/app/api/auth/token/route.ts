import { issueToken } from "@/lib/auth";
import { handle, json, requireUser } from "@/lib/http";

// POST /api/auth/token   (logged in)  -> a new bearer token for connecting an MCP client.
// It is shown once; only its hash is stored.
export const POST = handle(async (req) => {
  const user = await requireUser(req);
  return json({ token: await issueToken(user.id, 30) });
});
