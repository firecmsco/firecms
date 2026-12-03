import { DatabaseSync } from "node:sqlite";
import type {
    D1DatabaseLike,
    D1PreparedStatementLike,
    D1Result,
    DurableObjectNamespaceLike,
    R2BucketLike,
    R2ObjectLike
} from "../src/worker/cf_types";

/**
 * D1's binding API over Node's built-in SQLite, close enough to run the Worker's SQL
 * for real in tests. Same engine family as D1, including FTS5 and JSON functions.
 */
export function createTestD1(): D1DatabaseLike & { raw: DatabaseSync } {
    const raw = new DatabaseSync(":memory:");
    raw.exec("PRAGMA foreign_keys = ON");

    const plain = (row: unknown) => row ? { ...(row as Record<string, unknown>) } : null;

    const statement = (sql: string, values: unknown[] = []): D1PreparedStatementLike & { sql: string, values: unknown[] } => ({
        sql,
        values,
        bind: (...next: unknown[]) => statement(sql, next),
        async first<T>(column?: string) {
            const row = plain(raw.prepare(sql).get(...(values as any[])));
            if (!row) return null;
            return (column ? row[column] : row) as T;
        },
        async all<T>() {
            const rows = raw.prepare(sql).all(...(values as any[])).map(plain);
            return { results: rows as T[], success: true } satisfies D1Result<T>;
        },
        async run<T>() {
            const info = raw.prepare(sql).run(...(values as any[]));
            return { results: [] as T[], success: true, meta: { changes: info.changes } };
        }
    });

    return {
        raw,
        prepare: (sql: string) => statement(sql),
        async batch<T>(statements: D1PreparedStatementLike[]) {
            raw.exec("BEGIN");
            try {
                const results: D1Result<T>[] = [];
                for (const s of statements) results.push(await s.all<T>());
                raw.exec("COMMIT");
                return results;
            } catch (e) {
                raw.exec("ROLLBACK");
                throw e;
            }
        }
    };
}

export function createTestR2(): R2BucketLike & { objects: Map<string, { data: Uint8Array, object: R2ObjectLike }> } {
    const objects = new Map<string, { data: Uint8Array, object: R2ObjectLike }>();
    return {
        objects,
        async head(key) {
            return objects.get(key)?.object ?? null;
        },
        async get(key) {
            const entry = objects.get(key);
            if (!entry) return null;
            return { ...entry.object, body: new Blob([entry.data as BlobPart]).stream() };
        },
        async put(key, value, options) {
            const data = value instanceof ReadableStream
                ? new Uint8Array(await new Response(value).arrayBuffer())
                : typeof value === "string" ? new TextEncoder().encode(value) : new Uint8Array(value as ArrayBuffer);
            const object: R2ObjectLike = {
                key,
                size: data.byteLength,
                etag: "etag",
                httpEtag: "\"etag\"",
                uploaded: new Date(),
                httpMetadata: options?.httpMetadata,
                customMetadata: options?.customMetadata
            };
            objects.set(key, { data, object });
            return object;
        },
        async delete(keys) {
            for (const key of Array.isArray(keys) ? keys : [keys]) objects.delete(key);
        },
        async list(options) {
            const prefix = options?.prefix ?? "";
            const keys = [...objects.keys()].filter(k => k.startsWith(prefix)).sort();
            const direct: R2ObjectLike[] = [];
            const prefixes = new Set<string>();
            for (const key of keys) {
                const rest = key.slice(prefix.length);
                const slash = options?.delimiter ? rest.indexOf(options.delimiter) : -1;
                if (slash >= 0) prefixes.add(prefix + rest.slice(0, slash + 1));
                else direct.push(objects.get(key)!.object);
            }
            return { objects: direct, delimitedPrefixes: [...prefixes], truncated: false };
        }
    };
}

export function createTestRealtime(): DurableObjectNamespaceLike & { messages: unknown[], requests: string[] } {
    const messages: unknown[] = [];
    const requests: string[] = [];
    return {
        messages,
        requests,
        idFromName: (name: string) => ({ toString: () => name }),
        get: (id) => ({
            async fetch(input: Request | string, init?: RequestInit) {
                const url = typeof input === "string" ? input : input.url;
                requests.push(`${id.toString()} ${url}`);
                if (init?.body) messages.push(JSON.parse(String(init.body)));
                return new Response("{}");
            }
        })
    };
}
