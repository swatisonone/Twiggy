// Small helpers shared by the HTTP route handlers.

import { ZodError } from "zod";
import { AuthError, SESSION_COOKIE, userFromRequest, type User } from "./auth";
import { CommerceError } from "./commerce";

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });
}

class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function requireUser(req: Request): Promise<User> {
  const user = await userFromRequest(req);
  if (!user) throw new HttpError(401, "UNAUTHENTICATED", "Log in, or send a valid bearer token.");
  return user;
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new HttpError(400, "BAD_JSON", "The request body must be JSON.");
  }
}

const NOT_FOUND = new Set(["RESTAURANT_NOT_FOUND", "DISH_NOT_FOUND", "ORDER_NOT_FOUND"]);

/** Wraps a handler so every expected error becomes a clean JSON response with the right status. */
export function handle<Ctx>(fn: (req: Request, ctx: Ctx) => Promise<Response>) {
  return async (req: Request, ctx: Ctx): Promise<Response> => {
    try {
      return await fn(req, ctx);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: { code: err.code, message: err.message } }, err.status);
      if (err instanceof CommerceError) {
        return json({ error: { code: err.code, message: err.message } }, NOT_FOUND.has(err.code) ? 404 : 409);
      }
      if (err instanceof AuthError) return json({ error: { code: "AUTH", message: err.message } }, 400);
      if (err instanceof ZodError) {
        const message = err.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ");
        return json({ error: { code: "INVALID_INPUT", message } }, 422);
      }
      console.error("Unhandled error:", err instanceof Error ? err.message : err);
      return json({ error: { code: "INTERNAL", message: "Something went wrong." } }, 500);
    }
  };
}

/** Set-Cookie header value for the session. httpOnly keeps the token away from page scripts. */
export function sessionCookie(token: string | null): string {
  const secure = process.env.NODE_ENV === "production" ? " Secure;" : "";
  if (token === null) return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax;${secure} Max-Age=0`;
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax;${secure} Max-Age=${30 * 24 * 3600}`;
}
