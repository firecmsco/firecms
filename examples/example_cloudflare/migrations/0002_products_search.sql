-- Text search for products, generated with ftsMigration("products", ["name", "description"])
-- from @firecms/cloudflare/worker. The Worker finds products_fts by name.

CREATE VIRTUAL TABLE "products_fts" USING fts5("name", "description", content='products', content_rowid='rowid');

CREATE TRIGGER "products_fts_ai" AFTER INSERT ON "products" BEGIN
  INSERT INTO "products_fts"(rowid, "name", "description") VALUES (new.rowid, new."name", new."description");
END;

CREATE TRIGGER "products_fts_ad" AFTER DELETE ON "products" BEGIN
  INSERT INTO "products_fts"("products_fts", rowid, "name", "description") VALUES ('delete', old.rowid, old."name", old."description");
END;

CREATE TRIGGER "products_fts_au" AFTER UPDATE ON "products" BEGIN
  INSERT INTO "products_fts"("products_fts", rowid, "name", "description") VALUES ('delete', old.rowid, old."name", old."description");
  INSERT INTO "products_fts"(rowid, "name", "description") VALUES (new.rowid, new."name", new."description");
END;

INSERT INTO "products_fts"("products_fts") VALUES ('rebuild');
