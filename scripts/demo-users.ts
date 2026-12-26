// Creates the demo accounts listed in the README (safe to run again: existing accounts are skipped).
//   npm run demo:users            BASE_URL=https://... npm run demo:users
const BASE = (process.env.BASE_URL || "http://localhost:3000").replace(/\/$/, "");
const PASSWORD = "TwiggyDemo#2026";
const users = [
  { email: "asha@twiggy.test", name: "Asha", city: "Bengaluru", diet: "veg", allergens: ["peanut"], budget: 500, address: "12 MG Road, Bengaluru" },
  { email: "rahul@twiggy.test", name: "Rahul", city: "Chennai", diet: "nonveg", allergens: ["shellfish"], budget: 800, address: "4 Anna Salai, Chennai" },
  { email: "meera@twiggy.test", name: "Meera", city: "Mumbai", diet: "jain", allergens: ["gluten"], budget: 600, address: "9 Marine Drive, Mumbai" },
];
for (const u of users) {
  const res = await fetch(`${BASE}/api/auth/signup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...u, password: PASSWORD }),
  });
  const body = await res.json();
  console.log(u.email, res.status === 201 ? "created" : (body.error?.message ?? res.status));
}
export {};
