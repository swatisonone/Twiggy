// Users, passwords and tokens.
// - Passwords are hashed with scrypt and a random salt (Node's built-in crypto).
// - A token is 32 random bytes. Only its SHA-256 hash is stored, so a database
//   leak does not leak working tokens.
// - The same token works as the browser session cookie and as the MCP bearer token.

import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { q } from "./db";
import { CITY_CENTRES, normaliseCity } from "./geo";
import { DIETS, normaliseAllergen, type Diet } from "./rules";

export const SESSION_COOKIE = "twiggy_session";

export type User = {
  id: string;
  email: string;
  name: string;
  address: string;
  city: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  budget: number;
};

const USER_COLUMNS = "id, email, name, address, city, lat, lng, diet, allergens, budget";

// --- Input shapes (shared by sign-up, profile update and the eval-token endpoint) ---

export const ProfileInput = z.object({
  diet: z.enum(DIETS),
  allergens: z.array(z.string().min(1).max(40)).max(20).default([]),
  city: z.string().min(1).max(60),
  budget: z.number().int().positive().max(100000).default(500),
  address: z.string().max(300).default(""),
  name: z.string().max(80).default(""),
});
export type ProfileInput = z.infer<typeof ProfileInput>;

export const SignupInput = ProfileInput.extend({
  email: z.string().email().max(200),
  password: z.string().min(8).max(200),
});

export class AuthError extends Error {}

// --- Passwords --------------------------------------------------------------

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split("$");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = scryptSync(password, Buffer.from(saltHex, "hex"), expected.length);
  return timingSafeEqual(actual, expected);
}

// --- Users ------------------------------------------------------------------

export async function createUser(input: z.infer<typeof SignupInput>): Promise<User> {
  const city = normaliseCity(input.city);
  if (!city) throw new AuthError(`Twiggy delivers in: ${Object.keys(CITY_CENTRES).join(", ")}.`);
  const centre = CITY_CENTRES[city];
  const allergens = [...new Set(input.allergens.map(normaliseAllergen))];

  const existing = await q("SELECT 1 FROM users WHERE email = $1", [input.email.toLowerCase()]);
  if (existing.length > 0) throw new AuthError("An account with this email already exists.");

  const rows = await q<User>(
    `INSERT INTO users (email, password_hash, name, address, city, lat, lng, diet, allergens, budget)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING ${USER_COLUMNS}`,
    [
      input.email.toLowerCase(),
      hashPassword(input.password),
      input.name,
      input.address || `${city} city centre`,
      city,
      centre.lat,
      centre.lng,
      input.diet,
      allergens,
      input.budget,
    ],
  );
  return rows[0];
}

export async function checkLogin(email: string, password: string): Promise<User> {
  const rows = await q<User & { password_hash: string }>(
    `SELECT ${USER_COLUMNS}, password_hash FROM users WHERE email = $1`,
    [email.toLowerCase()],
  );
  const row = rows[0];
  // Same error for "no such user" and "wrong password", so emails can't be probed.
  if (!row || !verifyPassword(password, row.password_hash)) throw new AuthError("Wrong email or password.");
  const { password_hash: _drop, ...user } = row;
  return user;
}

export async function updateProfile(userId: string, input: ProfileInput): Promise<User> {
  const city = normaliseCity(input.city);
  if (!city) throw new AuthError(`Twiggy delivers in: ${Object.keys(CITY_CENTRES).join(", ")}.`);
  const centre = CITY_CENTRES[city];
  const rows = await q<User>(
    `UPDATE users SET name=$2, address=$3, city=$4, lat=$5, lng=$6, diet=$7, allergens=$8, budget=$9
     WHERE id=$1 RETURNING ${USER_COLUMNS}`,
    [
      userId,
      input.name,
      input.address || `${city} city centre`,
      city,
      centre.lat,
      centre.lng,
      input.diet,
      [...new Set(input.allergens.map(normaliseAllergen))],
      input.budget,
    ],
  );
  return rows[0];
}

// --- Tokens -----------------------------------------------------------------

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export async function issueToken(userId: string, days = 30): Promise<string> {
  const token = `twg_${randomBytes(32).toString("hex")}`;
  await q(`INSERT INTO tokens (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))`, [
    sha256(token),
    userId,
    days,
  ]);
  return token;
}

export async function revokeToken(token: string): Promise<void> {
  await q("DELETE FROM tokens WHERE token_hash = $1", [sha256(token)]);
}

export async function userFromToken(token: string | null | undefined): Promise<User | null> {
  if (!token) return null;
  const rows = await q<User>(
    `SELECT ${USER_COLUMNS.split(", ").map((c) => `u.${c}`).join(", ")}
     FROM tokens t JOIN users u ON u.id = t.user_id
     WHERE t.token_hash = $1 AND t.expires_at > now()`,
    [sha256(token)],
  );
  return rows[0] ?? null;
}

/** Reads the token from "Authorization: Bearer ..." or from the session cookie. */
export function tokenFromRequest(req: Request): string | null {
  const header = req.headers.get("authorization");
  if (header?.toLowerCase().startsWith("bearer ")) return header.slice(7).trim();
  const cookie = req.headers.get("cookie") ?? "";
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : null;
}

export async function userFromRequest(req: Request): Promise<User | null> {
  return userFromToken(tokenFromRequest(req));
}

export async function getUser(userId: string): Promise<User | null> {
  const rows = await q<User>(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [userId]);
  return rows[0] ?? null;
}
