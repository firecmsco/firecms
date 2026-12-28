import { isTagged, TYPE_KEY, WireColumn } from "../shared/wire.js";
import { HttpError } from "./errors.js";
import { TableInfo } from "./schema.js";

/**
 * How a date is stored in a column.
 * - `iso`: TEXT, ISO 8601. Sorts correctly as text. Default for TEXT columns.
 * - `unix_ms`: INTEGER milliseconds. Default for numeric columns (Prisma, JS Date.now()).
 * - `unix_seconds`: INTEGER seconds (Drizzle `integer({ mode: "timestamp" })`).
 */
export type DateStorage = "iso" | "unix_ms" | "unix_seconds";

export function defaultDateStorage(column: WireColumn): DateStorage {
    return column.affinity === "TEXT" || column.affinity === "BLOB" ? "iso" : "unix_ms";
}

/**
 * Convert a wire value into what gets bound for a column.
 */
export function toColumnValue(value: unknown, column: WireColumn, dateStorage?: DateStorage): unknown {
    if (value === undefined || value === null) return null;
    if (typeof value === "boolean") return value ? 1 : 0;
    if (typeof value === "number" || typeof value === "string") {
        return value;
    }
    if (isTagged(value)) {
        switch (value[TYPE_KEY]) {
            case "date":
                return encodeDate(value.value, dateStorage ?? defaultDateStorage(column));
            case "reference":
                return column.affinity === "INTEGER" && /^-?\d+$/.test(value.id) ? Number(value.id) : value.id;
            case "geopoint":
                return JSON.stringify({ latitude: value.latitude, longitude: value.longitude });
            case "vector":
                return JSON.stringify(value.value);
        }
    }
    if (Array.isArray(value) || typeof value === "object") {
        return JSON.stringify(toJsonValue(value));
    }
    throw new HttpError(400, "invalid_value", `Unsupported value for column "${column.name}"`);
}

/**
 * Deep conversion for values stored inside a JSON column. Dates become ISO strings and
 * references their id; the client turns them back using the collection's properties.
 */
export function toJsonValue(value: unknown): unknown {
    if (value === undefined) return undefined;
    if (value === null || typeof value !== "object") return value;
    if (Array.isArray(value)) return value.map(v => toJsonValue(v) ?? null);
    if (isTagged(value)) {
        switch (value[TYPE_KEY]) {
            case "date":
                return value.value;
            case "reference":
                return value.id;
            case "geopoint":
                return { latitude: value.latitude, longitude: value.longitude };
            case "vector":
                return value.value;
        }
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        const converted = toJsonValue(v);
        if (converted !== undefined) out[k] = converted;
    }
    return out;
}

/**
 * A scalar compared against a value extracted from JSON (`json_extract`, `json_each`).
 * JSON true/false come out of SQLite as 1/0.
 */
export function toJsonScalar(value: unknown): unknown {
    if (typeof value === "boolean") return value ? 1 : 0;
    const converted = toJsonValue(value);
    if (converted !== null && typeof converted === "object") return JSON.stringify(converted);
    return converted ?? null;
}

function encodeDate(iso: string, storage: DateStorage): string | number {
    const time = Date.parse(iso);
    if (Number.isNaN(time)) throw new HttpError(400, "invalid_value", `Invalid date: ${iso}`);
    switch (storage) {
        case "iso":
            return new Date(time).toISOString();
        case "unix_ms":
            return time;
        case "unix_seconds":
            return Math.floor(time / 1000);
    }
}

/**
 * Entity ids travel as strings. Bind them as numbers for integer id columns, so
 * `WHERE id = ?` can use the primary key.
 */
export function idToColumnValue(id: string, table: TableInfo): string | number {
    if (table.idIsInteger || table.columnsByName.get(table.idColumn)?.affinity === "INTEGER") {
        if (!/^-?\d+$/.test(id)) {
            throw new HttpError(404, "not_found", `No entity with id "${id}" in "${table.name}"`);
        }
        return Number(id);
    }
    return id;
}

export const ID_ALIAS = "__firecms_id";

export function rowToEntityParts(row: Record<string, unknown>): { id: string, values: Record<string, unknown> } {
    const { [ID_ALIAS]: id, ...values } = row;
    return { id: String(id), values };
}
