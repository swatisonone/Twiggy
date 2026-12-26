// Postgres access. One connection pool, plain SQL, two helpers:
//   q(sql, params)  -> rows
//   tx(fn)          -> run several statements in one transaction
// On first use the tables are created and the dataset is loaded if the database is empty,
// so a fresh database (local Docker or hosted) needs no manual setup.

import { readFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";

type Queryable = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> };

// Keep one pool across hot reloads in dev.
const globalForDb = globalThis as unknown as { pgPool?: pg.Pool; dbReady?: Promise<void> };

function pool(): pg.Pool {
  if (!globalForDb.pgPool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set. See .env.example.");
    globalForDb.pgPool = new pg.Pool({ connectionString: url, max: 5 });
  }
  return globalForDb.pgPool;
}

export async function q<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
  await ready();
  const res = await pool().query(sql, params);
  return res.rows as T[];
}

export type Tx = <T = any>(sql: string, params?: unknown[]) => Promise<T[]>;

/** Runs fn inside BEGIN/COMMIT. Any error rolls everything back. */
export async function tx<T>(fn: (t: Tx) => Promise<T>): Promise<T> {
  await ready();
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(async (sql, params = []) => (await client.query(sql, params)).rows);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// --- Schema -----------------------------------------------------------------

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text UNIQUE NOT NULL,
  password_hash text NOT NULL,
  name          text NOT NULL DEFAULT '',
  address       text NOT NULL DEFAULT '',
  city          text NOT NULL,
  lat           double precision NOT NULL,
  lng           double precision NOT NULL,
  diet          text NOT NULL CHECK (diet IN ('veg','jain','eggetarian','nonveg')),
  allergens     text[] NOT NULL DEFAULT '{}',
  budget        integer NOT NULL DEFAULT 500 CHECK (budget > 0),
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Login sessions and MCP bearer tokens. Only a SHA-256 hash of the token is stored.
CREATE TABLE IF NOT EXISTS tokens (
  token_hash text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS restaurants (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  city        text NOT NULL,
  cuisine     text NOT NULL,
  description text NOT NULL,
  lat         double precision NOT NULL,
  lng         double precision NOT NULL,
  rating      double precision NOT NULL,
  open_hours  text NOT NULL,
  is_open     boolean NOT NULL,
  price_band  integer NOT NULL
);
CREATE INDEX IF NOT EXISTS restaurants_city_idx ON restaurants(city);

CREATE TABLE IF NOT EXISTS dishes (
  id            text PRIMARY KEY,
  restaurant_id text NOT NULL REFERENCES restaurants(id),
  name          text NOT NULL,
  veg_type      text NOT NULL CHECK (veg_type IN ('veg','egg','nonveg')),
  jain_friendly boolean NOT NULL,
  spice_level   integer NOT NULL,
  allergens     text[] NOT NULL DEFAULT '{}',
  price         integer NOT NULL,
  prep_minutes  integer NOT NULL,
  rating        double precision NOT NULL
);
CREATE INDEX IF NOT EXISTS dishes_restaurant_idx ON dishes(restaurant_id);

-- One cart per user: the primary key starts with user_id, so carts can never mix.
CREATE TABLE IF NOT EXISTS cart_items (
  user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  dish_id  text NOT NULL REFERENCES dishes(id),
  quantity integer NOT NULL CHECK (quantity > 0),
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, dish_id)
);

-- preview_order writes a row here; place_order must present its id.
CREATE TABLE IF NOT EXISTS confirmations (
  id             text PRIMARY KEY,
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cart_hash      text NOT NULL,
  total          integer NOT NULL,
  needs_reconfirm boolean NOT NULL DEFAULT false,
  reconfirm_asked_at timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  used_at        timestamptz
);

CREATE TABLE IF NOT EXISTS orders (
  id             text PRIMARY KEY,
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id  text NOT NULL REFERENCES restaurants(id),
  total          integer NOT NULL,
  prep_minutes   integer NOT NULL,
  travel_minutes integer NOT NULL,
  address        text NOT NULL,
  placed_at      timestamptz NOT NULL DEFAULT now(),
  cancelled_at   timestamptz
);
CREATE INDEX IF NOT EXISTS orders_user_idx ON orders(user_id, placed_at DESC);

CREATE TABLE IF NOT EXISTS order_items (
  order_id text NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  dish_id  text NOT NULL REFERENCES dishes(id),
  name     text NOT NULL,
  price    integer NOT NULL,
  quantity integer NOT NULL,
  PRIMARY KEY (order_id, dish_id)
);

-- Genie chat history, stored whole so each turn continues the exact same conversation.
CREATE TABLE IF NOT EXISTS conversations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  messages   jsonb NOT NULL DEFAULT '[]',
  updated_at timestamptz NOT NULL DEFAULT now()
);
`;

// --- First-run setup --------------------------------------------------------

function ready(): Promise<void> {
  if (!globalForDb.dbReady) {
    globalForDb.dbReady = setup(pool()).catch((err) => {
      globalForDb.dbReady = undefined; // let the next request try again
      throw err;
    });
  }
  return globalForDb.dbReady;
}

async function setup(db: pg.Pool): Promise<void> {
  const client = await db.connect();
  try {
    // An advisory lock stops two server instances from creating or seeding at the same time.
    await client.query("SELECT pg_advisory_lock(7411)");
    await client.query(SCHEMA);
    const { rows } = await client.query("SELECT count(*)::int AS n FROM restaurants");
    if (rows[0].n === 0) await seed(client);
  } finally {
    await client.query("SELECT pg_advisory_unlock(7411)").catch(() => {});
    client.release();
  }
}

/** Loads data/restaurants.json and data/dishes.json. Ids are kept exactly as given. */
async function seed(db: Queryable): Promise<void> {
  const dir = path.join(process.cwd(), "data");
  const restaurants = readFileSync(path.join(dir, "restaurants.json"), "utf8");
  const dishes = readFileSync(path.join(dir, "dishes.json"), "utf8");

  await db.query("BEGIN");
  await db.query(
    `INSERT INTO restaurants (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
     SELECT id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band
     FROM jsonb_to_recordset($1::jsonb) AS r(
       id text, name text, city text, cuisine text, description text, lat double precision, lng double precision,
       rating double precision, open_hours text, is_open boolean, price_band integer)`,
    [restaurants],
  );
  await db.query(
    `INSERT INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
     SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level,
            ARRAY(SELECT jsonb_array_elements_text(allergens)), price, prep_minutes, rating
     FROM jsonb_to_recordset($1::jsonb) AS d(
       id text, restaurant_id text, name text, veg_type text, jain_friendly boolean, spice_level integer,
       allergens jsonb, price integer, prep_minutes integer, rating double precision)`,
    [dishes],
  );
  await db.query("COMMIT");
}
