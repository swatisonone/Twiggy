// The MCP endpoint: Streamable HTTP at /mcp, one bearer token per user.
//
// Stateless mode: every request builds a fresh server bound to the token's user,
// handles the JSON-RPC message, and returns. Nothing is kept in memory between
// requests, so it works on serverless hosting and scales to many instances.

import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { userFromRequest } from "@/lib/auth";
import { buildMcpServer } from "@/mcp/server";

export const maxDuration = 60;

function rpcError(status: number, message: string, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify({ jsonrpc: "2.0", error: { code: -32001, message }, id: null }), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

export async function POST(req: Request): Promise<Response> {
  const user = await userFromRequest(req);
  if (!user) {
    return rpcError(401, "Missing or invalid bearer token. Get one from POST /api/auth/login or POST /api/eval/token.", {
      "www-authenticate": 'Bearer realm="twiggy"',
    });
  }
  const server = buildMcpServer(user);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // stateless
    enableJsonResponse: true, // plain JSON replies instead of an event stream
  });
  await server.connect(transport);
  return transport.handleRequest(req);
}

// Stateless servers have no long-lived stream to open (GET) and no session to end (DELETE).
const notAllowed = () => rpcError(405, "Method not allowed. Send JSON-RPC with POST.", { allow: "POST" });
export const GET = notAllowed;
export const DELETE = notAllowed;
