-- Text search for plants, generated with
-- ftsMigration("plants", ["name", "latin_name", "description"]) from @firecms/cloudflare/worker.

CREATE VIRTUAL TABLE "plants_fts" USING fts5("name", "latin_name", "description", content='plants', content_rowid='rowid');

CREATE TRIGGER "plants_fts_ai" AFTER INSERT ON "plants" BEGIN
  INSERT INTO "plants_fts"(rowid, "name", "latin_name", "description") VALUES (new.rowid, new."name", new."latin_name", new."description");
END;

CREATE TRIGGER "plants_fts_ad" AFTER DELETE ON "plants" BEGIN
  INSERT INTO "plants_fts"("plants_fts", rowid, "name", "latin_name", "description") VALUES ('delete', old.rowid, old."name", old."latin_name", old."description");
END;

CREATE TRIGGER "plants_fts_au" AFTER UPDATE ON "plants" BEGIN
  INSERT INTO "plants_fts"("plants_fts", rowid, "name", "latin_name", "description") VALUES ('delete', old.rowid, old."name", old."latin_name", old."description");
  INSERT INTO "plants_fts"(rowid, "name", "latin_name", "description") VALUES (new.rowid, new."name", new."latin_name", new."description");
END;

INSERT INTO "plants_fts"("plants_fts") VALUES ('rebuild');
