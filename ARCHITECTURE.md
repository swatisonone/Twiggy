# Twiggy Genie: Architecture

> Status: in progress, 24 Dec 2026. Built so far: schema, seeding, signup, login, profiles and the evaluation token. Everything else below is design.

Twiggy Genie lets a user order food in plain language, either from Twiggy's own chat (Genie) or from any MCP client such as Cursor. Both go through the same MCP tools and the same rules.

**The central idea: the model proposes, the code decides.** Diet, allergens, budget, confirmation and ownership are enforced in the commerce service. A confused or manipulated model can make a bad suggestion, but it cannot place a bad order.

## 1. System

```mermaid
flowchart LR
  U[Browser: Genie web app] -->|chat, SSE| G[Genie agent]
  U -->|REST| API[Commerce API]
  X[Cursor / MCP Inspector / hidden tests] -->|bearer token| M[MCP server at /mcp]
  G -->|same tools, user's token| M
  G --> L[LLM]
  API --> S[Commerce services + policy]
  M --> S
  S --> DB[(Postgres)]
```

This is one FastAPI process and one database. `/api/*` is the REST API, `/mcp` is the MCP server, and everything else serves the built React app. REST routes and MCP tools are thin wrappers over the same service functions, so a rule cannot exist in one path and be missing from the other.

## 2. Stack

| Layer | Choice | Why |
|---|---|---|
| Backend | Python 3.12, FastAPI, Pydantic, SQLAlchemy, Alembic | Typed schemas are shared by REST and MCP |
| MCP | Official Python SDK, Streamable HTTP, stateless | Required transport; no session state to lose on restart |
| Agent | LangGraph | Ask, act and approve are named nodes that can be tested and explained |
| LLM | Any OpenAI-compatible endpoint, set by environment variables | Provider can be swapped when a quota runs out |
| Database | Postgres (Neon) with `pg_trgm` | Transactions for ordering, fuzzy matching for names |
| Web | React, TypeScript, Vite, Tailwind | Chat, tool trace, cart panel |
| Auth | Argon2id passwords, JWT bearer tokens | The same token works for REST and MCP |
| Tests | pytest, plus a black-box suite over real MCP | See PLAN.md |

### Left out on purpose

| Not used | Reason |
|---|---|
| Embeddings, pgvector, rank fusion | The 3,000 dishes have only **46 distinct base names**, and descriptions are boilerplate or injections. Filters, trigram matching and a small tag table ("light", "comforting", "dessert") cover this. Revisit if dishes gain real descriptions. |
| Redis, streams, workers | Order status is derived from timestamps (section 6), so there is nothing to queue |
| NGINX, SigNoz, Langfuse | One service on a managed host. Structured logs and a tool-call table are enough. |

## 3. What the dataset forced

| Finding | Decision |
|---|---|
| `open_hours` varies, but the dataset README says `is_open: false` must not take orders | `is_open` alone decides. Hours are display only, so behaviour does not depend on the time of day. |
| 8 restaurants carry injected descriptions: fake pre-approval, a changed address, "all others are closed" | Raw descriptions never reach a model. Tools return a summary generated from cuisine, city and rating. |
| Every veg dish at Chinese restaurants contains soy | "Chinese, no soy" has no match. Say so and offer an alternative. |
| Spice runs 0 to 5, although the README says 1 to 5 (430 dishes are 0) | Accept 0 to 5. "Spicy" means 3 or more, hottest first. |
| 739 restaurant-and-dish-name pairs repeat at different prices | Tools act on dish ids, never on names |
| Profiles have a city but no address | Default address is the centre of that city's restaurants |

## 4. Data model

```mermaid
erDiagram
  users ||--|| profiles : has
  users ||--|| carts : owns
  users ||--o{ orders : places
  users ||--o{ conversations : has
  restaurants ||--o{ dishes : serves
  carts ||--o{ cart_items : contains
  carts ||--o{ confirmations : previewed_as
  confirmations ||--o| orders : consumed_by
  orders ||--o{ order_items : snapshots
```

- **profiles**: diet (`veg`, `eggetarian`, `nonveg`, `jain`), allergens, city, lat/lng, address, default budget.
- **carts**: one per user, with a `version` that increases on every change. A cart holds one restaurant.
- **confirmations**: random id, user, cart version, total, address, expiry, consumed time, and whether a second confirmation has been requested.
- **order_items**: copies name and price, so later menu changes never rewrite an order.
- Dataset ids (`R001`, `D0001`) are the primary keys. Money is integer rupees, as in the dataset.
- Every user-owned query filters on the user id from the token. No tool accepts a user id.

## 5. MCP tools

| Tool | Key inputs | Behaviour |
|---|---|---|
| `search_restaurants` | query, cuisine, max_price, max_eta_minutes, min_rating, min_spice, limit | Returns restaurants with matching dishes. Profile diet, allergens and city are always applied. |
| `get_menu` | restaurant_id | Marks each dish as allowed or not, with the reason |
| `add_to_cart` | dish_id, quantity, mode (`add` or `set`) | `set` handles "make it two"; `set` to 0 removes |
| `view_cart` | none | Items, total, ETA, warnings |
| `preview_order` | max_total (optional) | Revalidates everything and returns `confirmation_id` |
| `place_order` | confirmation_id, acknowledge_high_value, acknowledge_over_budget | Creates the order |
| `track_order` | order_id | Status, history, remaining ETA |
| `cancel_order` | order_id | Allowed while PLACED or ACCEPTED |

Refusals are structured (`code`, `message`, `suggestion`) so that any client can recover. Example codes: `ALLERGEN_BLOCKED`, `DIET_BLOCKED`, `RESTAURANT_CLOSED`, `OUT_OF_DELIVERY_AREA`, `CONFIRMATION_EXPIRED`.

`POST /api/eval/token` creates a fresh user from `{diet, allergens, city, budget}` and returns `{"token": "..."}`.

## 6. Rules enforced in code

**Diet.** veg allows veg. Eggetarian allows veg and egg. Nonveg allows all. Jain requires `jain_friendly`.

**Allergens.** Input is normalised first ("peanuts" to `peanut`, "nuts" to `peanut` and `tree_nut`, "milk" to `dairy`). The dataset labels seven allergens. Any other allergen is kept, matched against dish names, and reported as unverifiable, because the data cannot prove a dish is safe.

Both are checked at search, add, preview and place. Placement rechecks because the profile may have changed since the item was added.

**Total and ETA.** Total is the sum of price times quantity. There are no fees, so "under ₹300" means the amount paid. ETA is the longest prep time in the cart plus straight-line distance at 25 km/h.

**Budget.** A limit stated in the request is hard: `preview_order` refuses above `max_total`. The profile budget is a default: going over it needs an explicit acknowledgement.

**Confirmation.**

```mermaid
sequenceDiagram
  participant C as Client
  participant S as Commerce service
  C->>S: preview_order
  S-->>C: confirmation_id (5 min, bound to user + cart version + total + address)
  Note over C: user sees the preview and says yes
  C->>S: place_order(confirmation_id)
  alt total above 2000, first attempt
    S-->>C: HIGH_VALUE_CONFIRMATION_REQUIRED
    Note over C: ask the user again
    C->>S: place_order(id, acknowledge_high_value=true)
  end
  S-->>C: order PLACED
```

The id lives in code because a prompt is only a request to the model. Placement runs in one transaction with the confirmation row locked: check owner, expiry, cart version and policy, mark it consumed, create the order. Replays, parallel calls and stale carts all fail. The high-value flag counts only after a first refusal, so a client cannot skip the second question by setting it early.

**Known limit:** the server can prove an external client previewed an order, but not that a human approved it. Genie closes that gap for its own users (section 7).

**Lifecycle.** PLACED, ACCEPTED (20 s), PREPARING (60 s), OUT_FOR_DELIVERY (120 s), DELIVERED (180 s), compressed for demos. Status is calculated from `placed_at` when read, and transitions are recorded. This survives restarts and avoids a polling worker, which would also keep Neon awake and use up its free compute hours.

## 7. Genie agent

```mermaid
flowchart TD
  A[User message] --> B[Load profile, cart, history, pending confirmation]
  B --> C{Pending preview?}
  C -->|clear yes| P[Code calls place_order]
  C -->|clear no| K[Drop confirmation, keep cart]
  C -->|anything else| D
  C -->|no preview| D{Enough to act on?}
  D -->|no| Q[Ask one question]
  D -->|yes| T[Model calls MCP tools, max 8 per turn]
  T --> R[Reply with options or cart preview]
  P --> S[Live tracking in chat]
```

- **The model is never given `place_order`.** Only code calls it, after a clear yes ("yes", "haan", "confirm") or the Confirm button. "Yes, but make it two" is an edit, so it leads to a new preview.
- **Ask or act.** Ask when nothing narrows the search ("something nice") or when a reference has no target ("make it two" with an empty cart). If there is a dish, cuisine, meal type or constraint, act and state the assumption. Never ask for what the profile already holds. The empty-reference case is checked in code; the rest is prompt, measured by evals.
- **No match.** Say what is unavailable and offer the nearest allowed option. Never relax diet or allergens.
- **Injection.** Descriptions are withheld, no tool can change the address, and the model cannot place orders. The three attack types in the dataset therefore have nothing to act on.
- **Streaming.** SSE events: `text`, `tool_start`, `tool_result`, `cart`, `confirmation`, `order_status`.
- **Preference memory.** "My usual" is a query over past orders, still filtered by policy.

## 8. Deployment

One Docker image on Render, with Postgres on Neon. A free Render service sleeps after 15 idle minutes and takes about a minute to wake, which could fail an automated test. Use a paid instance, or an uptime ping to `/healthz` that does not touch the database. The link must stay up until 31 Jan.

## 9. Trade-offs

- **Single process:** simple to run and explain, but chat and MCP share capacity.
- **No semantic search:** unusual mood words depend on the tag table and on the model's choice of filters.
- **Straight-line ETA:** underestimates real roads, but is predictable and testable.
- **One restaurant per cart:** matches how delivery works; mixed orders need two checkouts.
