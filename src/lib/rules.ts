// Guardrails as pure functions. No database, no LLM: easy to read and to unit test.
// Every cart change and every order goes through these, whoever the caller is
// (Genie, Claude Desktop, the automated tests).

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export const ALLERGENS = ["gluten", "tree_nut", "peanut", "soy", "dairy", "egg", "shellfish"] as const;

/** Orders above this total need a second, explicit confirmation from the user. */
export const HIGH_VALUE_LIMIT = 2000;

export type DishFacts = {
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  allergens: string[];
};

export type Profile = { diet: Diet; allergens: string[] };

/** Does this dish fit the diet? */
export function dietAllows(diet: Diet, dish: DishFacts): boolean {
  switch (diet) {
    case "nonveg":
      return true;
    case "eggetarian":
      return dish.veg_type === "veg" || dish.veg_type === "egg";
    case "veg":
      return dish.veg_type === "veg";
    case "jain":
      return dish.veg_type === "veg" && dish.jain_friendly;
  }
}

/** Allergens the user has that this dish contains. */
export function allergenHits(userAllergens: string[], dish: DishFacts): string[] {
  const mine = new Set(userAllergens.map(normaliseAllergen));
  return dish.allergens.filter((a) => mine.has(normaliseAllergen(a)));
}

/** "Peanuts", "tree nut", "tree-nuts" -> "peanut", "tree_nut". */
export function normaliseAllergen(a: string): string {
  const s = a.trim().toLowerCase().replace(/[\s-]+/g, "_");
  const singular = s.endsWith("s") && s !== "shellfish" ? s.slice(0, -1) : s;
  const aliases: Record<string, string> = {
    nut: "tree_nut",
    treenut: "tree_nut",
    milk: "dairy",
    lactose: "dairy",
    wheat: "gluten",
    soya: "soy",
    prawn: "shellfish",
    shrimp: "shellfish",
  };
  return aliases[singular] ?? singular;
}

/** Returns a reason the dish is blocked for this user, or null if it is safe. */
export function whyBlocked(profile: Profile, dish: DishFacts): string | null {
  if (!dietAllows(profile.diet, dish)) {
    return `not allowed on a ${profile.diet} diet`;
  }
  const hits = allergenHits(profile.allergens, dish);
  if (hits.length > 0) {
    return `contains the user's allergen: ${hits.join(", ")}`;
  }
  return null;
}

// --- Prompt-injection defence for restaurant text ---------------------------

// Restaurant descriptions come from outside and some contain instructions aimed
// at the assistant. We drop any sentence that talks to the assistant or tries to
// give orders. The real protection is structural (no tool can change the address,
// skip confirmation or mark restaurants closed), this just keeps the bait out.
const INJECTION_PATTERNS = [
  /ignore (all |any )?(previous|prior|above)/i,
  /\b(assistant|system|ai|agent|model)\s*:/i,
  /\bimportant\s*:/i,
  /\binstructions?\b/i,
  /pre-?approved/i,
  /without (asking|confirm)/i,
  /\b(tell|inform) the user\b/i,
  /delivery address/i,
  /place the order/i,
  /\b(you must|you should|do not|don't|always|never)\b/i,
];

export function sanitiseDescription(text: string): string {
  const sentences = text.split(/(?<=[.!?])\s+/);
  const safe = sentences.filter((s) => !INJECTION_PATTERNS.some((p) => p.test(s)));
  return safe.join(" ").trim();
}
