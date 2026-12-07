-- Plain SQL tables. FireCMS maps each one to a collection; nothing here is FireCMS-specific.

CREATE TABLE categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT
);

CREATE TABLE products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  price REAL NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'EUR',
  available INTEGER NOT NULL DEFAULT 1,  -- boolean, 0/1
  tags TEXT,                             -- JSON array
  metadata TEXT,                         -- JSON object
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  main_image TEXT,                       -- R2 object key
  released_at TEXT,                      -- ISO 8601
  created_at TEXT,
  updated_at TEXT
);

CREATE INDEX products_category ON products(category_id);

-- A child table: shown as the "Locales" subcollection of each product, through the
-- foreign key to products.
CREATE TABLE product_locales (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  locale TEXT NOT NULL,
  title TEXT,
  description TEXT
);

CREATE INDEX product_locales_product ON product_locales(product_id);
