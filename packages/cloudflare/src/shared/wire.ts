/**
 * Wire format between the FireCMS browser client and the FireCMS Worker.
 *
 * Plain JSON, plus a few tagged objects for values JSON cannot carry. This file has no
 * imports so both the browser bundle and the Worker bundle can share it.
 */

export const TYPE_KEY = "__firecms_type";

export type TaggedDate = { [TYPE_KEY]: "date"; value: string };
export type TaggedReference = { [TYPE_KEY]: "reference"; id: string; path: string };
export type TaggedGeoPoint = { [TYPE_KEY]: "geopoint"; latitude: number; longitude: number };
export type TaggedVector = { [TYPE_KEY]: "vector"; value: number[] };

export type TaggedValue = TaggedDate | TaggedReference | TaggedGeoPoint | TaggedVector;

export function isTagged(value: unknown): value is TaggedValue {
    return typeof value === "object" && value !== null && !Array.isArray(value) && TYPE_KEY in value;
}

export type WhereOp =
    | "<"
    | "<="
    | "=="
    | "!="
    | ">="
    | ">"
    | "array-contains"
    | "in"
    | "not-in"
    | "array-contains-any";

export const WHERE_OPS: readonly WhereOp[] = ["<", "<=", "==", "!=", ">=", ">", "array-contains", "in", "not-in", "array-contains-any"];

export interface CollectionTarget {
    /** Flattened collection path, e.g. `products/p1/product_locales`. */
    path: string;
    /** Unambiguous path segments. Preferred over `path` when present. */
    pathSegments?: string[];
}

export interface QueryRequest extends CollectionTarget {
    filter?: Record<string, [WhereOp, unknown]>;
    orderBy?: string;
    order?: "asc" | "desc";
    limit?: number;
    searchString?: string;
}

export interface GetRequest extends CollectionTarget {
    entityId: string;
}

export interface SaveRequest extends CollectionTarget {
    entityId?: string;
    values: Record<string, unknown>;
    status: "new" | "existing" | "copy";
}

export interface DeleteRequest extends CollectionTarget {
    entityId: string;
}

export interface UniqueRequest extends CollectionTarget {
    field: string;
    value: unknown;
    entityId?: string;
}

export interface WireEntity {
    id: string;
    path: string;
    pathSegments: string[];
    values: Record<string, unknown>;
}

export interface WireUser {
    uid: string;
    email: string | null;
    displayName: string | null;
    roles: string[];
}

export interface WireColumn {
    name: string;
    /** Declared type, as written in CREATE TABLE. May be empty. */
    type: string;
    affinity: "INTEGER" | "TEXT" | "REAL" | "NUMERIC" | "BLOB";
    notNull: boolean;
    primaryKey: boolean;
    hasDefault: boolean;
}

export interface WireTable {
    name: string;
    idColumn: string;
    /** True when ids are assigned by SQLite (INTEGER PRIMARY KEY or rowid). */
    idIsInteger: boolean;
    columns: WireColumn[];
    foreignKeys: { from: string; table: string; to: string }[];
    /** Name of the FTS5 table used for text search, when there is one. */
    ftsTable?: string;
}

export interface WireSchema {
    tables: WireTable[];
}

/** Message sent to realtime subscribers after a write through the Worker. */
export interface RealtimeChange {
    type: "change";
    table: string;
    id: string;
    op: "save" | "delete";
}

export interface WireError {
    error: {
        message: string;
        code: string;
    };
}

export interface StorageItem {
    bucket: string;
    fullPath: string;
    name: string;
}

export interface StorageListResponse {
    items: StorageItem[];
    prefixes: StorageItem[];
    nextPageToken?: string;
}

export interface StorageMetadataResponse {
    bucket: string;
    fullPath: string;
    name: string;
    size: number;
    contentType: string;
    customMetadata: Record<string, string>;
}

export const DEFAULT_BASE_PATH = "/api/firecms";
