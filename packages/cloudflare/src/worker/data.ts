import {
    CollectionTarget,
    DeleteRequest,
    GetRequest,
    QueryRequest,
    SaveRequest,
    UniqueRequest,
    WireEntity
} from "../shared/wire.js";
import { D1DatabaseLike } from "./cf_types.js";
import { HttpError } from "./errors.js";
import { quoteIdentifier as q, SchemaInfo, TableInfo } from "./schema.js";
import { buildLimit, buildOrderBy, buildWhere, idExpression, ParentConstraint, Params, selectList, TableOptions } from "./sql.js";
import { DateStorage, idToColumnValue, rowToEntityParts, toColumnValue } from "./values.js";

/**
 * Per-table options for the FireCMS Worker.
 */
export interface TableConfig {
    /** Keep the table out of the API entirely. */
    hidden?: boolean;
    /** Allow reads only. */
    readOnly?: boolean;
    /**
     * When this table is used as a subcollection, the column holding the parent's id,
     * keyed by parent table. Only needed when it cannot be inferred from a single
     * foreign key to the parent table.
     */
    parentColumns?: Record<string, string>;
    /** How date columns are stored. See {@link DateStorage}. */
    dates?: Record<string, DateStorage>;
    /** Columns searched when the table has no FTS5 index. Defaults to all TEXT columns. */
    searchColumns?: string[];
}

export interface DataContext {
    db: D1DatabaseLike;
    schema: SchemaInfo;
    tables: Record<string, TableConfig>;
    exposeTables: "all" | string[];
}

export interface ResolvedTarget {
    table: TableInfo;
    config: TableConfig;
    parent?: ParentConstraint;
    path: string;
    pathSegments: string[];
}

export function isExposed(ctx: Pick<DataContext, "tables" | "exposeTables">, name: string): boolean {
    if (ctx.tables[name]?.hidden) return false;
    return ctx.exposeTables === "all" || ctx.exposeTables.includes(name);
}

export function getTable(ctx: DataContext, name: string): TableInfo {
    const table = ctx.schema.tables.get(name);
    if (!table || !isExposed(ctx, name)) {
        throw new HttpError(404, "unknown_table", `Unknown table "${name}"`);
    }
    return table;
}

/**
 * `products` → table products.
 * `products/42/product_locales` → table product_locales, constrained to the rows whose
 * foreign key to `products` equals 42.
 */
export function resolveTarget(ctx: DataContext, target: CollectionTarget): ResolvedTarget {
    const segments = target.pathSegments ?? target.path.split("/").filter(Boolean);
    if (segments.length === 0 || segments.length % 2 === 0) {
        throw new HttpError(400, "invalid_path", `"${target.path}" is not a collection path`);
    }

    const table = getTable(ctx, segments[segments.length - 1]);
    const config = ctx.tables[table.name] ?? {};

    let parent: ParentConstraint | undefined;
    if (segments.length >= 3) {
        const parentTable = getTable(ctx, segments[segments.length - 3]);
        const parentId = segments[segments.length - 2];
        const column = parentColumn(table, config, parentTable);
        const columnInfo = table.columnsByName.get(column);
        if (!columnInfo) {
            throw new HttpError(500, "invalid_config", `parentColumns: unknown column "${column}" in "${table.name}"`);
        }
        parent = {
            column,
            value: columnInfo.affinity === "INTEGER" && /^-?\d+$/.test(parentId) ? Number(parentId) : parentId
        };
    }

    return { table, config, parent, path: segments.join("/"), pathSegments: segments };
}

function parentColumn(table: TableInfo, config: TableConfig, parentTable: TableInfo): string {
    const configured = config.parentColumns?.[parentTable.name];
    if (configured) return configured;
    const fks = table.foreignKeys.filter(fk => fk.table === parentTable.name);
    if (fks.length === 1) return fks[0].from;
    throw new HttpError(400, "unknown_parent_column", fks.length === 0
        ? `"${table.name}" has no foreign key to "${parentTable.name}". Add one, or set tables.${table.name}.parentColumns.${parentTable.name}`
        : `"${table.name}" has several foreign keys to "${parentTable.name}". Set tables.${table.name}.parentColumns.${parentTable.name}`);
}

function toEntity(target: ResolvedTarget, row: Record<string, unknown>): WireEntity {
    const { id, values } = rowToEntityParts(row);
    return { id, path: target.path, pathSegments: target.pathSegments, values };
}

function tableOptions(config: TableConfig): TableOptions {
    return { dates: config.dates, searchColumns: config.searchColumns };
}

export async function queryEntities(ctx: DataContext, request: QueryRequest): Promise<WireEntity[]> {
    const target = resolveTarget(ctx, request);
    const params = new Params();
    const where = buildWhere(target.table, tableOptions(target.config), params, {
        filter: request.filter,
        searchString: request.searchString,
        parent: target.parent
    });
    const orderBy = buildOrderBy(target.table, params, request.orderBy, request.order);
    const sql = `SELECT ${selectList(target.table)} FROM ${q(target.table.name)}${where}${orderBy}${buildLimit(request.limit)}`;
    const { results } = await ctx.db.prepare(sql).bind(...params.values).all();
    return results.map(row => toEntity(target, row));
}

export async function countEntities(ctx: DataContext, request: QueryRequest): Promise<number> {
    const target = resolveTarget(ctx, request);
    const params = new Params();
    const where = buildWhere(target.table, tableOptions(target.config), params, {
        filter: request.filter,
        searchString: request.searchString,
        parent: target.parent
    });
    const row = await ctx.db.prepare(`SELECT count(*) AS "count" FROM ${q(target.table.name)}${where}`)
        .bind(...params.values)
        .first<{ count: number }>();
    return row?.count ?? 0;
}

export async function getEntity(ctx: DataContext, request: GetRequest): Promise<WireEntity | null> {
    const target = resolveTarget(ctx, request);
    let id: string | number;
    try {
        id = idToColumnValue(request.entityId, target.table);
    } catch {
        return null;
    }
    const params = new Params();
    const conditions = [`${idExpression(target.table)} = ${params.add(id)}`];
    if (target.parent) conditions.push(`${q(target.parent.column)} = ${params.add(target.parent.value)}`);
    const row = await ctx.db.prepare(`SELECT ${selectList(target.table)} FROM ${q(target.table.name)} WHERE ${conditions.join(" AND ")}`)
        .bind(...params.values)
        .first();
    return row ? toEntity(target, row) : null;
}

export async function checkUnique(ctx: DataContext, request: UniqueRequest): Promise<boolean> {
    if (request.value === undefined || request.value === null || request.value === "") return true;
    const target = resolveTarget(ctx, request);
    const params = new Params();
    const where = buildWhere(target.table, tableOptions(target.config), params, {
        filter: { [request.field]: ["==", request.value] },
        parent: target.parent
    });
    let sql = `SELECT 1 AS found FROM ${q(target.table.name)}${where}`;
    if (request.entityId) {
        sql += ` AND ${idExpression(target.table)} != ${params.add(idOrRaw(request.entityId, target.table))}`;
    }
    const row = await ctx.db.prepare(sql + " LIMIT 1").bind(...params.values).first();
    return !row;
}

function idOrRaw(id: string, table: TableInfo): string | number {
    try {
        return idToColumnValue(id, table);
    } catch {
        return id;
    }
}

export async function saveEntity(ctx: DataContext, request: SaveRequest): Promise<WireEntity> {
    const target = resolveTarget(ctx, request);
    const { table, config } = target;
    if (config.readOnly) throw new HttpError(403, "read_only", `"${table.name}" is read-only`);

    const unknown = Object.keys(request.values ?? {}).filter(k => !table.columnsByName.has(k));
    if (unknown.length > 0) {
        throw new HttpError(400, "unknown_column",
            `Table "${table.name}" has no column ${unknown.map(k => `"${k}"`).join(", ")}. Add the column with a migration, or remove the property from the collection.`);
    }

    const params = new Params();
    const assignments = new Map<string, string>();
    for (const [key, value] of Object.entries(request.values ?? {})) {
        if (value === undefined) continue;
        const column = table.columnsByName.get(key)!;
        assignments.set(key, params.add(toColumnValue(value, column, config.dates?.[key])));
    }

    if (request.status === "existing") {
        if (!request.entityId) throw new HttpError(400, "missing_id", "Updating an entity needs its id");
        assignments.delete(table.idColumn);
        if (target.parent) assignments.delete(target.parent.column);
        const id = idToColumnValue(request.entityId, table);
        if (assignments.size === 0) {
            const entity = await getEntity(ctx, { ...request, entityId: request.entityId });
            if (!entity) throw new HttpError(404, "not_found", `No entity with id "${request.entityId}" in "${table.name}"`);
            return entity;
        }
        const set = [...assignments].map(([column, placeholder]) => `${q(column)} = ${placeholder}`).join(", ");
        const conditions = [`${idExpression(table)} = ${params.add(id)}`];
        if (target.parent) conditions.push(`${q(target.parent.column)} = ${params.add(target.parent.value)}`);
        const row = await ctx.db.prepare(`UPDATE ${q(table.name)} SET ${set} WHERE ${conditions.join(" AND ")} RETURNING ${selectList(table)}`)
            .bind(...params.values)
            .first();
        if (!row) throw new HttpError(404, "not_found", `No entity with id "${request.entityId}" in "${table.name}"`);
        return toEntity(target, row);
    }

    // new or copy
    if (target.parent) {
        assignments.set(target.parent.column, params.add(target.parent.value));
    }
    if (request.entityId && table.idColumn !== "rowid") {
        const numeric = /^-?\d+$/.test(request.entityId);
        // Integer ids are SQLite's to assign. The client offers a random id for every new
        // entity; it is used only where the id column can hold it.
        if (!table.idIsInteger || numeric) {
            assignments.set(table.idColumn, params.add(numeric && table.idIsInteger ? Number(request.entityId) : request.entityId));
        }
    }

    const sql = assignments.size === 0
        ? `INSERT INTO ${q(table.name)} DEFAULT VALUES RETURNING ${selectList(table)}`
        : `INSERT INTO ${q(table.name)} (${[...assignments.keys()].map(q).join(", ")}) VALUES (${[...assignments.values()].join(", ")}) RETURNING ${selectList(table)}`;
    const row = await ctx.db.prepare(sql).bind(...params.values).first();
    if (!row) throw new HttpError(500, "insert_failed", `Insert into "${table.name}" returned no row`);
    return toEntity(target, row);
}

export async function deleteEntity(ctx: DataContext, request: DeleteRequest): Promise<{ table: string, id: string }> {
    const target = resolveTarget(ctx, request);
    if (target.config.readOnly) throw new HttpError(403, "read_only", `"${target.table.name}" is read-only`);
    const params = new Params();
    const conditions = [`${idExpression(target.table)} = ${params.add(idToColumnValue(request.entityId, target.table))}`];
    if (target.parent) conditions.push(`${q(target.parent.column)} = ${params.add(target.parent.value)}`);
    await ctx.db.prepare(`DELETE FROM ${q(target.table.name)} WHERE ${conditions.join(" AND ")}`)
        .bind(...params.values)
        .run();
    return { table: target.table.name, id: request.entityId };
}
