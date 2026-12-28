import { WireColumn, WireTable } from "../shared/wire.js";
import { D1DatabaseLike } from "./cf_types.js";

export interface TableInfo extends WireTable {
    columnsByName: Map<string, WireColumn>;
}

export interface SchemaInfo {
    tables: Map<string, TableInfo>;
    /** Tables found but not usable, with the reason. Reported by /schema. */
    skipped: { name: string, reason: string }[];
}

const SCHEMA_TTL_MS = 30_000;
const cache = new Map<string, { schema: SchemaInfo, loadedAt: number }>();

export function quoteIdentifier(name: string): string {
    return `"${name.replace(/"/g, "\"\"")}"`;
}

/**
 * SQLite type affinity rules, section 3.1 of https://www.sqlite.org/datatype3.html
 */
export function columnAffinity(declaredType: string): WireColumn["affinity"] {
    const t = declaredType.toUpperCase();
    if (t.includes("INT")) return "INTEGER";
    if (t.includes("CHAR") || t.includes("CLOB") || t.includes("TEXT")) return "TEXT";
    if (t === "" || t.includes("BLOB")) return "BLOB";
    if (t.includes("REAL") || t.includes("FLOA") || t.includes("DOUB")) return "REAL";
    return "NUMERIC";
}

export function isSystemTable(name: string, migrationsTable: string): boolean {
    return name.startsWith("sqlite_")
        || name.startsWith("_cf_")
        || name === migrationsTable;
}

export async function getSchema(db: D1DatabaseLike, options: {
    cacheKey: string,
    migrationsTable: string,
    forceReload?: boolean
}): Promise<SchemaInfo> {
    const cached = cache.get(options.cacheKey);
    if (!options.forceReload && cached && Date.now() - cached.loadedAt < SCHEMA_TTL_MS) {
        return cached.schema;
    }
    const schema = await loadSchema(db, options.migrationsTable);
    cache.set(options.cacheKey, { schema, loadedAt: Date.now() });
    return schema;
}

export function invalidateSchema(cacheKey: string) {
    cache.delete(cacheKey);
}

type TableListRow = { schema: string, name: string, type: string, wr: number };
type TableInfoRow = { cid: number, name: string, type: string, notnull: number, dflt_value: unknown, pk: number };
type ForeignKeyRow = { table: string, from: string, to: string | null };

async function loadSchema(db: D1DatabaseLike, migrationsTable: string): Promise<SchemaInfo> {
    const list = (await db.prepare("PRAGMA table_list").all<TableListRow>()).results;

    const virtualTables = new Set(list.filter(t => t.schema === "main" && t.type === "virtual").map(t => t.name));
    const candidates = list.filter(t => t.schema === "main" && t.type === "table" && !isSystemTable(t.name, migrationsTable));

    const tables = new Map<string, TableInfo>();
    const skipped: SchemaInfo["skipped"] = [];
    if (candidates.length === 0) return { tables, skipped };

    // One round trip for all tables: two PRAGMA statements per table, in a batch.
    const statements = candidates.flatMap(t => [
        db.prepare(`PRAGMA table_info(${quoteIdentifier(t.name)})`),
        db.prepare(`PRAGMA foreign_key_list(${quoteIdentifier(t.name)})`)
    ]);
    const results = await db.batch(statements);

    candidates.forEach((t, i) => {
        const columnRows = results[i * 2].results as unknown as TableInfoRow[];
        const fkRows = results[i * 2 + 1].results as unknown as ForeignKeyRow[];

        const columns: WireColumn[] = columnRows.map(c => ({
            name: c.name,
            type: c.type ?? "",
            affinity: columnAffinity(c.type ?? ""),
            notNull: Boolean(c.notnull),
            primaryKey: c.pk > 0,
            hasDefault: c.dflt_value !== null && c.dflt_value !== undefined
        }));

        const pkColumns = columnRows.filter(c => c.pk > 0);
        const withoutRowid = Boolean(t.wr);
        let idColumn: string;
        let idIsInteger: boolean;
        if (pkColumns.length === 1) {
            idColumn = pkColumns[0].name;
            // Only an exact "INTEGER PRIMARY KEY" aliases the rowid and gets assigned by SQLite.
            idIsInteger = !withoutRowid && (pkColumns[0].type ?? "").toUpperCase() === "INTEGER";
        } else if (pkColumns.length === 0 && !withoutRowid) {
            idColumn = "rowid";
            idIsInteger = true;
        } else {
            skipped.push({
                name: t.name,
                reason: pkColumns.length > 1
                    ? "composite primary keys are not supported"
                    : "WITHOUT ROWID table with no primary key"
            });
            return;
        }

        const ftsName = `${t.name}_fts`;
        tables.set(t.name, {
            name: t.name,
            idColumn,
            idIsInteger,
            columns,
            columnsByName: new Map(columns.map(c => [c.name, c])),
            foreignKeys: fkRows.map(fk => ({
                from: fk.from,
                table: fk.table,
                // A foreign key without an explicit target column points at the primary key.
                to: fk.to ?? ""
            })),
            ftsTable: virtualTables.has(ftsName) ? ftsName : undefined
        });
    });

    return { tables, skipped };
}

export function toWireTable(table: TableInfo): WireTable {
    const { columnsByName: _, ...wire } = table;
    return wire;
}
