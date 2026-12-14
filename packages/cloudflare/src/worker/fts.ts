import { quoteIdentifier as q } from "./schema.js";

/**
 * SQL for a migration that adds FTS5 text search to a table: the `<table>_fts` index,
 * the triggers that keep it in sync, and a rebuild for rows that already exist.
 * The Worker picks the index up by name; nothing else to configure.
 *
 * Note: D1 cannot export a database that contains virtual tables, so `wrangler d1 export`
 * stops working once you add one (drop it, export, recreate it).
 *
 * ```bash
 * node -e 'import("@firecms/cloudflare/worker").then(m => console.log(m.ftsMigration("products", ["name", "description"])))' \
 *   > migrations/0002_products_search.sql
 * ```
 */
export function ftsMigration(table: string, columns: string[]): string {
    if (columns.length === 0) throw new Error("ftsMigration needs at least one column");
    const fts = `${table}_fts`;
    const cols = columns.map(q).join(", ");
    const newCols = columns.map(c => `new.${q(c)}`).join(", ");
    const oldCols = columns.map(c => `old.${q(c)}`).join(", ");
    const trigger = (suffix: string) => q(`${table}_fts_${suffix}`);

    return `CREATE VIRTUAL TABLE ${q(fts)} USING fts5(${cols}, content=${sqlString(table)}, content_rowid='rowid');

CREATE TRIGGER ${trigger("ai")} AFTER INSERT ON ${q(table)} BEGIN
  INSERT INTO ${q(fts)}(rowid, ${cols}) VALUES (new.rowid, ${newCols});
END;

CREATE TRIGGER ${trigger("ad")} AFTER DELETE ON ${q(table)} BEGIN
  INSERT INTO ${q(fts)}(${q(fts)}, rowid, ${cols}) VALUES ('delete', old.rowid, ${oldCols});
END;

CREATE TRIGGER ${trigger("au")} AFTER UPDATE ON ${q(table)} BEGIN
  INSERT INTO ${q(fts)}(${q(fts)}, rowid, ${cols}) VALUES ('delete', old.rowid, ${oldCols});
  INSERT INTO ${q(fts)}(rowid, ${cols}) VALUES (new.rowid, ${newCols});
END;

INSERT INTO ${q(fts)}(${q(fts)}) VALUES ('rebuild');
`;
}

function sqlString(value: string): string {
    return `'${value.replace(/'/g, "''")}'`;
}
