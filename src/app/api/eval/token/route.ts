import { randomBytes } from "node:crypto";
import { z } from "zod";
import { createUser, issueToken } from "@/lib/auth";
import { DIETS } from "@/lib/rules";
import { handle, json, readJson } from "@/lib/http";

// The contract used by the automated tests:
//   POST /api/eval/token  {"diet": "veg"|"jain"|"eggetarian"|"nonveg", "allergens": [...], "city": "...", "budget": 500}
//   -> {"token": "..."}   a fresh user with that profile; the token is the MCP bearer token.
const EvalProfile = z.object({
  diet: z.enum(DIETS),
  allergens: z.array(z.string()).default([]),
  city: z.string().min(1),
  budget: z.number().int().positive().default(500),
});

export const POST = handle(async (req) => {
  const profile = EvalProfile.parse(await readJson(req));
  const user = await createUser({
    ...profile,
    email: `eval-${randomBytes(8).toString("hex")}@eval.twiggy.test`,
    password: randomBytes(24).toString("hex"), // nobody logs in as this user; only the token is used
    name: "Eval user",
    address: "",
  });
  const token = await issueToken(user.id, 7);
  return json({ token });
});
