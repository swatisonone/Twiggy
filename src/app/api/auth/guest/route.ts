import { randomBytes } from "node:crypto";
import { z } from "zod";
import { createUser, issueToken } from "@/lib/auth";
import { DIETS } from "@/lib/rules";
import { handle, json, readJson, sessionCookie } from "@/lib/http";

const GuestInput = z.object({
  diet: z.enum(DIETS).default("veg"),
  allergens: z.array(z.string()).default([]),
  city: z.string().default("Bengaluru"),
  budget: z.number().int().positive().default(500),
});

// POST /api/auth/guest   one-click private account for trying the app, no email needed.
export const POST = handle(async (req) => {
  const profile = GuestInput.parse(await readJson(req));
  const user = await createUser({
    ...profile,
    email: `guest-${randomBytes(8).toString("hex")}@guest.twiggy.test`,
    password: randomBytes(24).toString("hex"),
    name: "Guest",
    address: "",
  });
  const token = await issueToken(user.id, 7);
  return json({ user }, 201, { "set-cookie": sessionCookie(token) });
});
