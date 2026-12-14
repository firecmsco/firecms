-- Demo data for local development: `pnpm db:seed`.
INSERT INTO categories (id, name, description) VALUES
  (1, 'Footwear', 'Shoes, boots and sandals'),
  (2, 'Headwear', 'Hats and caps'),
  (3, 'Accessories', NULL);

INSERT INTO products (id, name, description, price, currency, available, tags, metadata, category_id, released_at, created_at, updated_at) VALUES
  ('trail-runner', 'Trail runner', 'Lightweight running shoe with a grippy sole.', 89.9, 'EUR', 1, '["running","outdoor"]', '{"sku":"TR-001","weight_grams":280}', 1, '2026-03-01T00:00:00.000Z', '2026-02-10T09:00:00.000Z', '2026-02-10T09:00:00.000Z'),
  ('city-sneaker', 'City sneaker', 'Everyday sneaker in canvas.', 59, 'EUR', 1, '["casual"]', '{"sku":"CS-014","weight_grams":340}', 1, '2025-09-15T00:00:00.000Z', '2026-01-05T09:00:00.000Z', '2026-01-05T09:00:00.000Z'),
  ('wool-beanie', 'Wool beanie', 'Warm knitted beanie.', 24.5, 'EUR', 0, '["winter","knit"]', '{"sku":"WB-002"}', 2, NULL, '2026-01-20T09:00:00.000Z', '2026-01-20T09:00:00.000Z'),
  ('sun-hat', 'Sun hat', 'Wide brim hat for summer.', 32, 'USD', 1, '["summer","outdoor"]', NULL, 2, '2026-05-01T00:00:00.000Z', '2026-02-01T09:00:00.000Z', '2026-02-01T09:00:00.000Z'),
  ('canvas-tote', 'Canvas tote', 'Sturdy bag for daily errands.', 18, 'EUR', 1, '[]', NULL, 3, NULL, '2026-02-15T09:00:00.000Z', '2026-02-15T09:00:00.000Z');

INSERT INTO product_locales (id, product_id, locale, title, description) VALUES
  ('trail-runner-es', 'trail-runner', 'es', 'Zapatilla de trail', 'Zapatilla ligera con suela de agarre.'),
  ('trail-runner-de', 'trail-runner', 'de', 'Trailschuh', NULL),
  ('sun-hat-fr', 'sun-hat', 'fr', 'Chapeau de soleil', NULL);
