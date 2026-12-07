import { ftsMigration } from "../src/worker/fts";

export const TEST_SCHEMA = `
CREATE TABLE categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL
);

CREATE TABLE products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT UNIQUE,
  price REAL,
  published INTEGER NOT NULL DEFAULT 0,
  tags TEXT,
  metadata TEXT,
  category_id INTEGER REFERENCES categories(id),
  created_at TEXT,
  released_at INTEGER
);

CREATE TABLE product_locales (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  locale TEXT NOT NULL,
  title TEXT
);

CREATE TABLE notes (
  body TEXT
);

CREATE TABLE pairs (
  a TEXT,
  b TEXT,
  PRIMARY KEY (a, b)
);

CREATE TABLE secrets (
  id TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE d1_migrations (
  id INTEGER PRIMARY KEY,
  name TEXT
);

${ftsMigration("products", ["name"])}
`;
