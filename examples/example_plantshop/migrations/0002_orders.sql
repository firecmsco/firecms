-- Orders. This demo deliberately stores no customer details: no names, emails or
-- addresses, only what was bought and the order's status.

CREATE TABLE orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | paid | shipped | delivered | cancelled
  total REAL NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'EUR',
  notes TEXT,
  placed_at TEXT NOT NULL,
  shipped_at TEXT
);

CREATE INDEX orders_status ON orders(status);

CREATE TABLE order_items (
  id TEXT PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  plant_id TEXT REFERENCES plants(id) ON DELETE SET NULL,
  pot_size TEXT,
  quantity INTEGER NOT NULL DEFAULT 1,
  unit_price REAL NOT NULL
);

CREATE INDEX order_items_order ON order_items(order_id);
