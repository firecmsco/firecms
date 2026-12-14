-- The catalogue. Plain SQL: the storefront Worker reads these tables directly,
-- and FireCMS edits them.

CREATE TABLE categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT
);

CREATE TABLE plants (
  id TEXT PRIMARY KEY,                    -- URL slug, e.g. "monstera"
  name TEXT NOT NULL,
  latin_name TEXT,
  description TEXT,                       -- markdown
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  price REAL NOT NULL DEFAULT 0,          -- "from" price shown in the shop
  currency TEXT NOT NULL DEFAULT 'EUR',
  published INTEGER NOT NULL DEFAULT 0,   -- boolean: listed in the shop
  light TEXT,                             -- low | medium | bright | direct
  watering TEXT,                          -- weekly | biweekly | monthly
  difficulty TEXT,                        -- easy | medium | expert
  pet_friendly INTEGER NOT NULL DEFAULT 0,
  height_cm INTEGER,
  tags TEXT,                              -- JSON array
  care TEXT,                              -- JSON object
  main_image TEXT,                        -- R2 object key
  created_at TEXT,
  updated_at TEXT
);

CREATE INDEX plants_category ON plants(category_id);
CREATE INDEX plants_published ON plants(published);

-- Pot sizes of a plant, each with its own price and stock. Shown in FireCMS as the
-- "Variants" subcollection of each plant, through the foreign key.
CREATE TABLE plant_variants (
  id TEXT PRIMARY KEY,
  plant_id TEXT NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  pot_size TEXT NOT NULL,
  price REAL NOT NULL,
  stock INTEGER NOT NULL DEFAULT 0,
  sku TEXT UNIQUE
);

CREATE INDEX plant_variants_plant ON plant_variants(plant_id);
