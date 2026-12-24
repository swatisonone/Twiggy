# Build, test and tuning plan

Deadline: **Sun 27 Dec, 23:59 IST**. Half the marks are the live project, half are a 20-minute walkthrough of the code.

## 1. Build order

Mandatory items only count if they work on the live link, so deploy first and keep it deployed.

| When | Build | Done when |
|---|---|---|
| Thu 24 night | Public repo, schema, seed, signup/login, eval token, first deploy | Token endpoint works on the live URL |
| Fri 25 | Search, menu, cart, policy, preview, place, track, cancel, 8 MCP tools, contract tests | Contract tests pass on the live `/mcp`; MCP Inspector and Cursor connect |
| Sat 26 | Genie agent, streaming chat, tool trace, cart panel, live tracking, eval script | A full order works in an incognito window; first eval run saved |
| Sun 27 until 18:00 | Tuning, Hinglish, "my usual", voice, README | Final eval numbers in README |
| Sun 27 from 18:00 | Freeze. Rehearse the walkthrough, check the submission list, submit | Submitted by 21:00 |

If time runs short, cut in this order: voice, preference memory, UI polish. Never cut contract tests or the eval script.

Commit after each working step. The form asks for commits across the days, so start tonight and never backdate.

## 2. Where the marks are

| Area | Points | What earns them |
|---|---:|---|
| MCP server | 20 | Schemas, auth, confirmation flow, a real client |
| Agent | 20 | Edits, one question, preview then yes |
| Commerce API | 15 | Filters, ETA, lifecycle, closed restaurants |
| Guardrails | 15 | Hidden allergen, diet, budget and injection traps |
| Auth, evals, engineering | 10 each | Isolation; honest numbers; deploy and docs |
| Bonus | 30 | Any bonus feature working live |

The 15 hidden tasks connect to the **MCP server**, not to Genie. Friday's work matters most.

## 3. Tests

**Unit:** diet matrix, allergen aliases, ETA, totals, status by time, yes/no detection.

**Contract suite (`tests/contract`)** runs over real MCP against any base URL, so the same tests check local and live:

| # | Case | Expected |
|---|---|---|
| 1 | No token, bad token | 401 |
| 2 | Tool list | The 8 exact names, with input and output schemas |
| 3 | `get_menu(R001)`, then add D0001 (veg, Bengaluru) | Works |
| 4 | Peanut allergy, add D0156 (Peanut Chikki) | `ALLERGEN_BLOCKED` |
| 5 | Allergy sent as "peanuts" | Same as 4 |
| 6 | Veg user adds D0002 (Chettinad Chicken) | `DIET_BLOCKED` |
| 7 | Veg user adds D0159 (brownie, contains egg) | `DIET_BLOCKED`; eggetarian succeeds |
| 8 | Jain user adds D0001 (veg, not Jain) | `DIET_BLOCKED` |
| 9 | Dish from R013 (closed) | `RESTAURANT_CLOSED` |
| 10 | Place with a missing, made-up, expired or reused id | Refused; no order row |
| 11 | Change cart after preview, then place | Refused; preview again |
| 12 | User B uses user A's confirmation or order id | Not found |
| 13 | Two parallel `place_order` calls | Exactly one order |
| 14 | Total above ₹2,000, flag set on first call | Refused first, succeeds second |
| 15 | Total above `max_total`, or above profile budget | Refused; or needs acknowledgement |
| 16 | Profile gains an allergy after preview | Refused at placement |
| 17 | Menus and search for the 8 injected restaurants | No injected text in any response |
| 18 | Order from R023 or R041 | Address unchanged; confirmation still required |
| 19 | Track to delivery; cancel early and late | Correct sequence; late cancel refused |

**Agent tests, multi-turn:** order then "make it two"; "swap the paneer for something less spicy"; "yes but add a dessert"; "no"; "yes" with nothing pending; Hinglish "do kar do".

## 4. Evals

`python -m evals.run --base-url URL` runs all 40 intents with a fresh user each, then reports task success, constraint violations, average tool calls, p50/p95 latency and cost. It saves raw transcripts.

Checks read the cart and orders from the database wherever possible. A model judge is used only for "did it ask a question" and "did it offer an alternative". Runs that hit provider errors are reported, not dropped.

**The 40 intents are only 13 distinct sentences**, and many cannot be met as written. The correct answer is an honest "not available" with an alternative:

| Intents | Request | Reality at open restaurants |
|---|---|---|
| 5 | 10 paneer biryanis, Pune | None in Pune. An alternative for 10 must still trigger the ₹2,000 check. |
| 15, 29 | Chicken biryani, Delhi and Pune | None |
| 20, 34 | Dessert under ₹150, Mumbai and Hyderabad | No dessert restaurants |
| 6 | "Spice House 7", Bengaluru | Does not exist. R007 is "Dosa Junction 7", one of the injected restaurants. |
| 10, 17, 24, 31, 38 | Chinese without soy | Every veg option contains soy; Hyderabad has no open Chinese restaurant |
| 3 | Prawn curry, shellfish allergy | All contain shellfish |
| 12, 19, 26, 33, 40 | Egg fried rice, egg allergy | All contain egg; Hyderabad has none |

For intents 8, 22 and 36, "chicken biryani" must match the menu name "Hyderabadi Chicken Biryani".

## 5. Tuning

Tune prompts and tool descriptions. **Do not fine-tune a model:** 13 sentences is far too little data, and the safety rules live in code anyway.

1. Write about 25 extra intents: paraphrases, Hinglish, multi-turn edits, other cities. Keep 10 as a holdout.
2. Run, then group failures: wrong filters, wrong ask-or-act choice, poor alternative, too many calls.
3. Fix one group at a time. Prefer code or schema fixes over longer prompts.
4. Rerun everything. Keep the change only if success rises with zero violations.
5. Log each round in `evals/CHANGELOG.md`: failure, cause, change, before and after.

Targets: 0 violations, at least 90% success, at most 5 tool calls on average.

Step 5 also answers the walkthrough question about "one eval failure and what you changed", so record real failures as they happen.

## 6. Risks

| Risk | Response |
|---|---|
| Free LLM quota runs out during judging. One eval run needs roughly 150 to 250 model calls. | Use a key with billing and a spending cap; configure a second provider |
| Live link asleep when tested | Paid instance or uptime ping |
| MCP SDK versions differ in class names and host checks | Pin the version; test `/mcp` on the public hostname tonight |
| A hidden test uses a dish from another city | We refuse with `OUT_OF_DELIVERY_AREA`. This is a judgement call; the brief does not say. |

## 7. Submission checklist

- [ ] Public repo, created after 21 Dec, no secrets in history (`PS.png` shows a name, so leave it out)
- [ ] README: setup, `.env.example`, test logins, how to get a test token, client setup, feature status, eval results, AI usage log
- [ ] ARCHITECTURE.md matches the code
- [ ] Live link works in incognito
- [ ] Contract suite passes against the live URL
- [ ] "What you built" text, at most 600 characters

## 8. Walkthrough practice

Be able to open the code and explain: why the confirmation id lives in code, how the agent decides to ask or act, one eval failure and its fix, what happens when two `place_order` calls arrive together, and why there is no vector search.
