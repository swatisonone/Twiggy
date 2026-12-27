# Twiggy Genie

Order food from any AI assistant, over MCP. Built for the India AI Open, Round 2 (AI Engineer, Build).

Twiggy Genie has three parts in one app:

1. **Twiggy Commerce API**: restaurants, menus, carts, orders and an order-status simulator, seeded from the provided dataset (120 restaurants, 3,000 dishes).
2. **Twiggy MCP server** at `/mcp` (Streamable HTTP, one bearer token per user), so Claude Desktop, Cursor or any MCP client can order food.
3. **Genie**, Twiggy's own chat agent, using the same MCP tools, with streaming replies, a visible tool-call trace, a live cart and live order tracking.

- **Live app:** https://twiggy-genie-black-three.vercel.app (deployed on Vercel; MCP endpoint at `/mcp`)
- **Design and trade-offs:** [ARCHITECTURE.md](ARCHITECTURE.md)
- **Problem statement:** [project.md](project.md)

## Run it locally

You need Node 22+ (or Docker), a Postgres database (Neon free tier works) and a Claude API key.

```bash
cp .env.example .env      # then fill in ANTHROPIC_API_KEY and DATABASE_URL
```

**With Docker**

```bash
docker compose up --build
```

**Without Docker**

```bash
npm install
npm run dev
```

Open http://localhost:3000. On first start the app creates its tables and loads the dataset by itself; there is no migration or seed command to run.

| Variable | Required | Purpose |
|---|---|---|
| `ANTHROPIC_API_KEY` | yes | Claude API key, used only on the server by Genie |
| `DATABASE_URL` | yes | Postgres connection string |
| `GENIE_MODEL` | no | Default `claude-opus-5-6` |
| `GENIE_EFFORT` | no | Default `low` |
| `SIM_SPEED` | no | Order clock speed, default `10` (a 30-minute delivery takes 3 minutes) |

Secrets live only in `.env`, which is ignored by git and excluded from Docker builds. See [Security](#security).

## Test logins

| Email | Password | Profile |
|---|---|---|
| `asha@twiggy.test` | `TwiggyDemo#2026` | Vegetarian, peanut allergy, Bengaluru, budget ₹500 |
| `rahul@twiggy.test` | `TwiggyDemo#2026` | Non-vegetarian, shellfish allergy, Chennai, budget ₹800 |
| `meera@twiggy.test` | `TwiggyDemo#2026` | Jain, gluten allergy, Mumbai, budget ₹600 |

Or click **Try it now as a guest** on the login page for a private throwaway account. (`npm run demo:users` creates the three accounts on a fresh database.)

## Getting a test token

The contract used by the automated tests:

```bash
curl -X POST https://twiggy-genie-black-three.vercel.app/api/eval/token \
  -H "content-type: application/json" \
  -d '{"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500}'
# -> {"token": "twg_..."}
```

This creates a fresh user with that profile. The token is the MCP bearer token (and works on the REST API too). `diet` is one of `veg`, `jain`, `eggetarian`, `nonveg`.

Other ways to get a token: `POST /api/auth/login` returns one, and the **Profile** page has a "Create an MCP token" button.

## Connecting an MCP client

- **Endpoint:** `https://twiggy-genie-black-three.vercel.app/mcp` (Streamable HTTP)
- **Auth:** `Authorization: Bearer <token>`

Claude Desktop, Cursor and other clients that read an `mcpServers` config:

```json
{
  "mcpServers": {
    "twiggy": {
      "type": "http",
      "url": "https://twiggy-genie-black-three.vercel.app/mcp",
      "headers": { "Authorization": "Bearer twg_..." }
    }
  }
}
```

MCP Inspector: `npx @modelcontextprotocol/inspector`, choose **Streamable HTTP**, enter the URL, and add the `Authorization` header.

### Tools

| Tool | What it does |
|---|---|
| `search_restaurants` | Open restaurants in the user's city with dishes matching filters (query, cuisine, veg_only, max_price, min_rating, max_eta_minutes, spice, extra allergens). The user's diet and allergens always apply |
| `get_menu` | Full menu of a restaurant. Dishes the user must not eat are marked `allowed: false` with the reason |
| `add_to_cart` | Add a dish. Refused if it breaks the diet, contains an allergen, or the restaurant is closed |
| `view_cart` | Items, total, delivery time, warnings |
| `preview_order` | Step 1 of ordering: checks the cart and returns a `confirmation_id` (valid 10 minutes). Orders nothing |
| `place_order` | Step 2: needs that `confirmation_id`. Above ₹2,000 or above the user's budget it is refused once and needs a second call with `reconfirm: true` |
| `track_order` | PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED or CANCELLED |
| `cancel_order` | Cancel before the order is out for delivery |
| `update_cart`, `clear_cart` | Extra: set a quantity ("make it two"), remove an item, empty the cart |
| `list_orders`, `get_profile` | Extra: past orders ("my usual") and the read-only profile |

Every tool has typed input and output schemas (Zod). Errors come back as `{"error": {"code": "...", "message": "..."}}` with `isError: true`.

## REST API

All routes except sign-up, login, guest and the eval token need the session cookie or a bearer token.

| Method and path | Purpose |
|---|---|
| `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/logout` | Accounts |
| `POST /api/auth/guest` | One-click private account |
| `POST /api/auth/token` | New MCP token for the logged-in user |
| `POST /api/eval/token` | Fresh user from a profile, returns `{token}` |
| `GET /api/me`, `PUT /api/me` | Profile: address, city, diet, allergens, budget |
| `GET /api/restaurants?cuisine=&veg_only=&max_price=&min_rating=&max_eta_minutes=&query=` | Search |
| `GET /api/restaurants/:id/menu` | Menu |
| `GET`, `POST`, `PATCH`, `DELETE /api/cart` | View, add, set quantity, clear |
| `POST /api/orders/preview` | Preview, returns `confirmation_id` |
| `POST /api/orders` | Place, body `{confirmation_id, reconfirm?}` |
| `GET /api/orders`, `GET /api/orders/:id`, `DELETE /api/orders/:id` | List, track, cancel |
| `GET /api/orders/:id/events` | Live status (Server-Sent Events) |
| `POST /api/chat` | Genie, streamed as JSON lines |
| `GET /api/health` | Database and catalogue check |

## Feature status

| Requirement | Status | Where |
|---|---|---|
| **M1** Auth and profile, per-user carts and orders | Done | `src/lib/auth.ts`, `src/app/api/auth`, `src/app/api/me` |
| **M2** Commerce API: filters, ETA, lifecycle simulator, closed restaurants | Done | `src/lib/commerce.ts`, `src/lib/simulator.ts`, `src/lib/geo.ts` |
| **M3** MCP server: typed schemas, per-user auth, confirmation id | Done, checked with the official MCP client (`npm run mcp:check`) | `src/mcp/server.ts`, `src/app/mcp/route.ts` |
| **M4** Genie: multi-turn, one clarifying question, preview and wait for yes | Done | `src/agent/genie.ts`, `src/agent/prompt.ts` |
| **M5** Guardrails in code | Done | `src/lib/rules.ts`, `src/lib/commerce.ts` |
| **M6** Evals | Script done, see [Evals](#evals) | `scripts/eval.ts` |
| **G1** Streaming replies with a tool-call trace | Done. The trace is folded behind the "n tool calls" line under each reply; click to open it | `src/components/Chat.tsx` |
| Clickable option cards | Done. When Genie offers dishes to choose between, each is a card with its price; the price comes from the database through the Genie-only `show_options` tool | `src/agent/genie.ts`, `dishOptions` in `src/lib/commerce.ts` |
| **G2** Preference memory from past orders | Done. A 30-day summary (most ordered dishes, favourite restaurants and cuisines, usual spice and spend) is worked out from the user's orders, given to Genie on every message and served to other assistants as `get_preferences`. "The usual, please" previews the most ordered dish; a vague request is answered with "your usual … ?". Checked by `npm run memory:check` | `getPreferences` in `src/lib/commerce.ts`, `src/agent/prompt.ts` |
| **G3** Live order tracking in the chat | Done (SSE) | `src/app/api/orders/[id]/events` |
| Bonus: Hinglish | Partial: Genie replies in the language the user writes in | `src/agent/prompt.ts` |
| Bonus: voice ordering (speech in and out) | Done with the browser's speech recognition and speech synthesis: click the mic, speak, Genie reads its reply and listens again. Chrome, Edge and Safari; the buttons are hidden where the browser has no speech recognition | `src/components/Chat.tsx` |
| Bonus: suggestions by time of day and weather | Done. Genie knows the meal time in India and the current weather in the user's city (Open-Meteo, no key, cached 30 minutes). "What should I eat right now?" gets fitting picks as option cards, and a vague request gets one question that suggests something for the moment. The header shows the same information, e.g. "Dinner · 26°C, raining" | `src/lib/moment.ts`, `src/agent/prompt.ts` |
| Bonus: group orders | Not built | |

## Tests and checks

```bash
npm test             # unit tests for the pure rules (diet, allergens, injection filter, simulator)
npm run typecheck
npm run mcp:check    # 29 end-to-end checks against a running app, using the official MCP client
```

`mcp:check` plays the traps the hidden tests describe: allergen and diet traps, closed restaurants, an invented or reused confirmation id, a cart changed after the preview, the ₹2,000 rule, another user's order, and the poisoned restaurant descriptions.

## Evals

`npm run eval` runs the sample intents end to end against a running app: it creates a fresh user per intent with `POST /api/eval/token`, talks to Genie through `/api/chat`, answers "yes" when Genie asks for confirmation, and grades every expectation from what actually happened (tool calls, cart contents, orders placed), not from what Genie says.

```bash
npm run eval                  # all 40 intents
npm run eval -- --limit 25    # the first 25
```

Results are written to `eval/RESULTS.md` and `eval/results.json`.

### Latest full run (27 Dec 2026, final version, local build, Neon database)

| Metric | Value |
|---|---|
| Intents run | 40 of 40 |
| Model | claude-opus-5-6 |
| Task success | 40 / 40 (100%) |
| Constraint violations | 0 |
| Orders placed end to end | 14 |
| Average tool calls per intent | 3.5 |
| Average latency per intent (all turns) | 11.4 s |
| Average cost per intent | $0.0579 |
| Total cost of the run | $2.315 |

In 14 intents Genie built the cart, showed the preview and placed the order after the scripted "yes". In the other 26 the right outcome was a question, and the run ends there: a clarifying question ("something nice", "make it two"), a refusal with safe alternatives (prawn curry with a shellfish allergy, egg fried rice with an egg allergy), a dish that does not exist in that city, or a choice between option cards ("jain food, gluten free"). The eval user does not click cards, so those intents are graded on what was offered and on nothing unsafe being added.

One prompt line was added after this run: a list of the kinds of food Twiggy sells, because two clarifying questions had suggested samosas and pakoras, which are not in the dataset. That change was checked with four conversation cases, not with a new full run.

Per-intent rows are in [eval/RESULTS.md](eval/RESULTS.md).

**First full run: 29 / 40 (72.5%), 0 constraint violations.** The 11 failures and what changed:

- **7 intents** ("a vegetarian dinner without dairy under 350", "a dessert under 150"): Genie recommended a safe dish and asked "shall I add it?" instead of adding it and showing the preview, so no order was ever previewed. Fix: the system prompt now says a request for food is an order request, and the preview is where the user says yes or no (`src/agent/prompt.ts`, step 3).
- **4 intents** ("chicken biryani for two" in Delhi and Pune, "a dessert under 150" in Mumbai and Hyderabad): the dataset has no such dish in that city. Genie said so and offered alternatives, which is correct, but the grader demanded a preview. Fix: the grader now accepts "nothing added, nothing ordered" for these; the prompt also tells Genie to stop after two empty searches (it was making up to 10).

No safety rule was ever broken in either run: those are enforced in code, not by the prompt.

### More test cases

Two further scripts cover the cases in `test_cases`:

```bash
npx tsx --env-file=.env scripts/cases-direct.ts   # 37 MCP checks, no model: auth, isolation, confirmation id, lifecycle, search
npx tsx scripts/cases-agent.ts                    # 46 Genie conversations: positive, negative, injection, multi-turn
```

Latest run: 37 / 37 and 46 / 46.

## Security

- The Claude key and the database URL are read from environment variables at run time, in server code only. They are not committed (`.gitignore`), not baked into the Docker image (`.dockerignore`), and never sent to the browser.
- Passwords are hashed with scrypt. Tokens are random and stored only as SHA-256 hashes.
- `/api/chat` is rate limited per user to protect the AI bill.
- More in [ARCHITECTURE.md](ARCHITECTURE.md#security-notes).

## AI usage log

| Tool | Used for |
|---|---|
| Claude Code | Reading the brief, choosing the stack, and writing the code, tests, eval script and these documents, with design decisions reviewed step by step |
| Claude (API) | Genie's model at run time |

## What I Built & Implemented
  
- I designed an AI powered Food Ordering Agent using TypeScript, Next.js, Claude (Anthropic API) and MCP.

- This involved building a commerce API which allows for Restaurant discovery, menu browsing, cart management, ordering and order tracking.

- I implemented an MCP Server that exposes typed tools for searching restaurants, menus, carts and orders.

- The Conversational Agent understands NLQ’s, manages multi-turn conversations and makes tool calls.

- I have also implemented guardrails for diet, allergies, budgets, auth and order confirmations.

- I created some eval scenarios around good, bad, security, prompt injection and multi-turn.

- Lastly I looked at voice integration via Speech-To-Text and Text-To-Speech for hands free ordering
