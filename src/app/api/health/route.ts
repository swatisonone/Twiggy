import { q } from "@/lib/db";
import { json } from "@/lib/http";

// GET /api/health   a quick "is it up" check: database reachable, catalogue loaded, which model Genie uses.
export async function GET() {
  try {
    const [row] = await q<{ restaurants: number; dishes: number }>(
      "SELECT (SELECT count(*)::int FROM restaurants) AS restaurants, (SELECT count(*)::int FROM dishes) AS dishes",
    );
    return json({ ok: true, ...row, model: process.env.GENIE_MODEL || "claude-opus-5-6" });
  } catch {
    return json({ ok: false }, 503);
  }
}
