# Twiggy Genie

Order food in plain language, from Twiggy's own chat or from any MCP client. Built for India AI Open, Round 2.

**In progress.** Design: [ARCHITECTURE.md](ARCHITECTURE.md). Build plan: [PLAN.md](PLAN.md).

| Feature | Status |
|---|---|
| Schema, dataset seeding | Done |
| Signup, login, profile, evaluation token | Done |
| Search, menus, cart, orders | Not started |
| MCP server | Not started |
| Genie chat | Not started |
| Evals | Not started |

## Run it locally

Needs Python 3.12 and Docker.

```bash
python -m venv .venv
source .venv/Scripts/activate      # macOS and Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env               # then set JWT_SECRET, using the command in the file
docker compose up -d --wait
alembic upgrade head
python -m app.seed
uvicorn app.main:app --reload
```

API docs: http://localhost:8000/docs

## Get a test token

```bash
curl -X POST http://localhost:8000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Pune","budget":500}'
```

Each call creates a new user and returns `{"token": "..."}`. Send it as `Authorization: Bearer <token>`.

- `diet`: `veg`, `eggetarian`, `nonveg` or `jain`
- `city`: Bengaluru, Chennai, Delhi, Hyderabad, Mumbai or Pune
- `budget` is optional

## Test

```bash
pytest
```

Tests need the Docker database. They create a separate `twiggy_test` database.

## AI usage log

- 24 Dec: Claude Code analysed the dataset, drafted the architecture and plan, and wrote the schema, seeding, auth and tests.
