import { QueryRequest, WHERE_OPS, WhereOp } from "../shared/wire.js";
import { HttpError } from "./errors.js";
import { quoteIdentifier as q, TableInfo } from "./schema.js";
import { DateStorage, ID_ALIAS, toColumnValue, toJsonScalar } from "./values.js";

/** D1 allows at most 100 bound parameters per statement. */
export const MAX_BOUND_PARAMETERS = 100;

/**
 * Collects bound values and hands out numbered placeholders (`?1`, `?2`, ...), so one
 * value can be referenced several times (the LIKE pattern in text search).
 */
export class Params {
    readonly values: unknown[] = [];

    add(value: unknown): string {
        this.values.push(value);
        if (this.values.length > MAX_BOUND_PARAMETERS) {
            throw new HttpError(400, "too_many_parameters",
                `This query needs more than ${MAX_BOUND_PARAMETERS} values, the D1 limit per statement. Use fewer values in "in" filters.`);
        }
        return `?${this.values.length}`;
    }
}

export interface ParentConstraint {
    column: string;
    value: unknown;
}

export interface TableOptions {
    dates?: Record<string, DateStorage>;
    searchColumns?: string[];
}

/** SQL expression selecting the entity id. */
export function idExpression(table: TableInfo): string {
    return table.idColumn === "rowid" ? "rowid" : q(table.idColumn);
}

export function selectList(table: TableInfo): string {
    return `${idExpression(table)} AS ${q(ID_ALIAS)}, *`;
}

/**
 * Resolve a property key to an SQL expression. A top-level key must be a column; a
 * dotted key (`address.city`) reads inside a JSON column. The JSON path is bound, never
 * interpolated.
 */
export function fieldExpression(table: TableInfo, key: string, params: Params): { sql: string, column?: TableInfo["columns"][number], nested: boolean } {
    const column = table.columnsByName.get(key);
    if (column) return { sql: q(column.name), column, nested: false };
    if (key === table.idColumn) return { sql: idExpression(table), nested: false };

    const [first, ...rest] = key.split(".");
    const base = table.columnsByName.get(first);
    if (base && rest.length > 0) {
        const jsonPath = "$" + rest.map(segment => "." + JSON.stringify(segment)).join("");
        return { sql: `json_extract(${q(base.name)}, ${params.add(jsonPath)})`, nested: true };
    }
    throw new HttpError(400, "unknown_column", `Unknown column "${key}" in table "${table.name}"`);
}

export function buildWhere(table: TableInfo, options: TableOptions, params: Params, {
    filter,
    searchString,
    parent
}: {
    filter?: QueryRequest["filter"],
    searchString?: string,
    parent?: ParentConstraint
}): string {
    const conditions: string[] = [];

    if (parent) {
        conditions.push(`${q(parent.column)} = ${params.add(parent.value)}`);
    }

    for (const [key, entry] of Object.entries(filter ?? {})) {
        if (!entry) continue;
        if (!Array.isArray(entry) || entry.length !== 2 || !WHERE_OPS.includes(entry[0])) {
            throw new HttpError(400, "invalid_filter", `Invalid filter for "${key}"`);
        }
        const [op, value] = entry as [WhereOp, unknown];
        conditions.push(buildCondition(table, options, params, key, op, value));
    }

    const search = searchString?.trim();
    if (search) {
        conditions.push(buildSearch(table, options, params, search));
    }

    return conditions.length > 0 ? ` WHERE ${conditions.join(" AND ")}` : "";
}

function buildCondition(table: TableInfo, options: TableOptions, params: Params, key: string, op: WhereOp, value: unknown): string {
    const field = fieldExpression(table, key, params);
    const convert = (v: unknown) => field.column
        ? toColumnValue(v, field.column, options.dates?.[field.column.name])
        : toJsonScalar(v);
    const list = (v: unknown) => {
        if (!Array.isArray(v)) throw new HttpError(400, "invalid_filter", `Filter "${op}" on "${key}" needs an array`);
        return v;
    };

    switch (op) {
        case "==":
            return value === null ? `${field.sql} IS NULL` : `${field.sql} = ${params.add(convert(value))}`;
        case "!=":
            return value === null ? `${field.sql} IS NOT NULL` : `${field.sql} != ${params.add(convert(value))}`;
        case "<":
        case "<=":
        case ">":
        case ">=":
            return `${field.sql} ${op} ${params.add(convert(value))}`;
        case "in": {
            const values = list(value);
            if (values.length === 0) return "0";
            return `${field.sql} IN (${values.map(v => params.add(convert(v))).join(", ")})`;
        }
        case "not-in": {
            const values = list(value);
            if (values.length === 0) return "1";
            return `${field.sql} NOT IN (${values.map(v => params.add(convert(v))).join(", ")})`;
        }
        case "array-contains":
            return `EXISTS (SELECT 1 FROM json_each(${field.sql}) WHERE json_each.value = ${params.add(toJsonScalar(value))})`;
        case "array-contains-any": {
            const values = list(value);
            if (values.length === 0) return "0";
            return `EXISTS (SELECT 1 FROM json_each(${field.sql}) WHERE json_each.value IN (${values.map(v => params.add(toJsonScalar(v))).join(", ")}))`;
        }
    }
}

/**
 * Text search. With a `<table>_fts` FTS5 table, a prefix match on every word; without
 * one, a case-insensitive LIKE across the table's text columns.
 */
function buildSearch(table: TableInfo, options: TableOptions, params: Params, search: string): string {
    if (table.ftsTable) {
        const words = search.split(/\s+/).filter(Boolean).slice(0, 16);
        const match = words.map(w => `"${w.replace(/"/g, "\"\"")}"*`).join(" ");
        return `rowid IN (SELECT rowid FROM ${q(table.ftsTable)} WHERE ${q(table.ftsTable)} MATCH ${params.add(match)})`;
    }

    const columns = options.searchColumns
        ?? table.columns.filter(c => c.affinity === "TEXT").map(c => c.name);
    const expressions = [idExpression(table), ...columns.filter(c => c !== table.idColumn).map(c => {
        if (!table.columnsByName.has(c)) throw new HttpError(500, "invalid_config", `searchColumns: unknown column "${c}" in "${table.name}"`);
        return q(c);
    })];
    const pattern = params.add(`%${search.replace(/[\\%_]/g, m => "\\" + m)}%`);
    return `(${expressions.map(e => `${e} LIKE ${pattern} ESCAPE '\\'`).join(" OR ")})`;
}

export function buildOrderBy(table: TableInfo, params: Params, orderBy?: string, order?: "asc" | "desc"): string {
    const direction = order === "desc" ? "DESC" : "ASC";
    const id = idExpression(table);
    if (!orderBy || orderBy === table.idColumn) return ` ORDER BY ${id} ${direction}`;
    const field = fieldExpression(table, orderBy, params);
    // The id breaks ties so pages stay stable when the sort column has duplicates.
    return ` ORDER BY ${field.sql} ${direction}, ${id} ${direction}`;
}

export function buildLimit(limit?: number): string {
    if (limit === undefined || limit === null) return "";
    if (!Number.isInteger(limit) || limit < 0) throw new HttpError(400, "invalid_limit", "limit must be a non-negative integer");
    return ` LIMIT ${limit}`;
}
