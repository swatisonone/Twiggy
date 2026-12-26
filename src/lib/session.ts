// Reads the signed-in user inside server components (pages), from the session cookie.
import { cookies } from "next/headers";
import { SESSION_COOKIE, userFromToken, type User } from "./auth";

export async function currentUser(): Promise<User | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return userFromToken(token);
}
