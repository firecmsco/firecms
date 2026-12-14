import {
    CollectionTarget,
    DEFAULT_BASE_PATH,
    DeleteRequest,
    GetRequest,
    QueryRequest,
    SaveRequest,
    UniqueRequest,
    WireSchema
} from "../shared/wire.js";
import { trimTrailingSlashes } from "../shared/strings.js";
import { AuthenticatedUser, Authenticator } from "./auth.js";
import { D1DatabaseLike, DurableObjectNamespaceLike, ExecutionContextLike, R2BucketLike } from "./cf_types.js";
import {
    checkUnique,
    countEntities,
    DataContext,
    deleteEntity,
    getEntity,
    isExposed,
    queryEntities,
    resolveTarget,
    saveEntity,
    TableConfig
} from "./data.js";
import { errorResponse, HttpError, jsonResponse } from "./errors.js";
import { broadcastChange, connectRealtime } from "./realtime.js";
import { getSchema, invalidateSchema, toWireTable } from "./schema.js";
import { deleteObject, downloadObject, listObjects, objectMetadata, StorageContext, uploadObject, validateKey } from "./storage.js";

export type FireCMSAction = "read" | "write" | "delete" | "files:read" | "files:write" | "files:delete";

export interface FireCMSWorkerConfig {
    /** The D1 binding, e.g. `env.DB`. */
    db: D1DatabaseLike;
    /** Who is calling. Use {@link cloudflareAccess} or your own. Required: there is no anonymous mode. */
    auth: Authenticator;
    /**
     * Fine-grained check after authentication. Defaults to allowing every signed-in user
     * everything.
     */
    authorize?: (args: { user: AuthenticatedUser, action: FireCMSAction, table?: string, key?: string }) => boolean | Promise<boolean>;
    /** The R2 binding for file fields, e.g. `env.BUCKET`. Without it, file routes return 404. */
    bucket?: R2BucketLike;
    /** Name reported in storage URLs (`r2://<bucketName>/<key>`). Defaults to "default". */
    bucketName?: string;
    /** The FireCMSRealtime Durable Object namespace. Without it, clients fall back to polling. */
    realtime?: DurableObjectNamespaceLike;
    /** Per-table options, keyed by table name. */
    tables?: Record<string, TableConfig>;
    /** Which tables the API serves. Defaults to every user table. */
    exposeTables?: "all" | string[];
    /** Where the API is mounted. Defaults to `/api/firecms`. */
    basePath?: string;
    /** Your wrangler `migrations_table`, hidden from the API. Defaults to `d1_migrations`. */
    migrationsTable?: string;
}

export interface FireCMSWorker<Env> {
    /** Handles requests under `basePath`; returns `undefined` for anything else. */
    handle(request: Request, env: Env, ctx?: ExecutionContextLike): Promise<Response | undefined>;
    /** Like `handle`, but answers 404 for paths outside `basePath`. */
    fetch(request: Request, env: Env, ctx?: ExecutionContextLike): Promise<Response>;
}

/**
 * Build the FireCMS API for a Worker.
 *
 * ```ts
 * import { cloudflareAccess, createFireCMSWorker, FireCMSRealtime } from "@firecms/cloudflare/worker";
 *
 * export { FireCMSRealtime };
 *
 * const firecms = createFireCMSWorker((env: Env) => ({
 *     db: env.DB,
 *     bucket: env.BUCKET,
 *     realtime: env.FIRECMS_REALTIME,
 *     auth: cloudflareAccess()
 * }));
 *
 * export default { fetch: firecms.fetch };
 * ```
 */
export function createFireCMSWorker<Env = any>(configure: (env: Env) => FireCMSWorkerConfig): FireCMSWorker<Env> {

    const handle = async (request: Request, env: Env, ctx?: ExecutionContextLike): Promise<Response | undefined> => {
        const config = configure(env);
        const basePath = trimTrailingSlashes(config.basePath ?? DEFAULT_BASE_PATH);
        const url = new URL(request.url);
        if (url.pathname !== basePath && !url.pathname.startsWith(basePath + "/")) return undefined;
        const route = url.pathname.slice(basePath.length) || "/";
        const cacheKey = basePath;

        try {
            return await route_(request, url, route, config, cacheKey, ctx, env);
        } catch (e) {
            const message = e instanceof Error ? e.message : "";
            if (/no such (table|column)/i.test(message)) invalidateSchema(cacheKey);
            return errorResponse(e);
        }
    };

    return {
        handle,
        fetch: async (request, env, ctx) => (await handle(request, env, ctx)) ?? jsonResponse({ error: { message: "Not found", code: "not_found" } }, 404)
    };
}

async function route_(
    request: Request,
    url: URL,
    route: string,
    config: FireCMSWorkerConfig,
    cacheKey: string,
    ctx: ExecutionContextLike | undefined,
    env: unknown
): Promise<Response> {

    const method = request.method.toUpperCase();
    const isRead = method === "GET" || method === "HEAD";
    if (!isRead) assertNotCrossSite(request, url);

    const user = await config.auth(request, env);
    if (!user) throw new HttpError(401, "unauthenticated", "Not signed in");

    const authorize = async (action: FireCMSAction, details: { table?: string, key?: string } = {}) => {
        if (config.authorize && !(await config.authorize({ user, action, ...details }))) {
            throw new HttpError(403, "forbidden", `Not allowed: ${action}${details.table ? ` on "${details.table}"` : ""}`);
        }
    };

    if (route === "/me" && isRead) return jsonResponse({ user });

    const dataContext = async (): Promise<DataContext> => ({
        db: config.db,
        schema: await getSchema(config.db, { cacheKey, migrationsTable: config.migrationsTable ?? "d1_migrations" }),
        tables: config.tables ?? {},
        exposeTables: config.exposeTables ?? "all"
    });

    if (route === "/schema" && isRead) {
        await authorize("read");
        const data = await dataContext();
        const body: WireSchema & { skipped: { name: string, reason: string }[] } = {
            tables: [...data.schema.tables.values()].filter(t => isExposed(data, t.name)).map(toWireTable),
            skipped: data.schema.skipped
        };
        return jsonResponse(body);
    }

    if (route.startsWith("/data/") && method === "POST") {
        const body = await readJson(request);
        const data = await dataContext();
        const table = resolveTarget(data, body as CollectionTarget).table.name;
        switch (route) {
            case "/data/query":
                await authorize("read", { table });
                return jsonResponse({ entities: await queryEntities(data, body as QueryRequest) });
            case "/data/count":
                await authorize("read", { table });
                return jsonResponse({ count: await countEntities(data, body as QueryRequest) });
            case "/data/get":
                await authorize("read", { table });
                return jsonResponse({ entity: await getEntity(data, body as GetRequest) });
            case "/data/unique":
                await authorize("read", { table });
                return jsonResponse({ unique: await checkUnique(data, body as UniqueRequest) });
            case "/data/save": {
                await authorize("write", { table });
                const entity = await saveEntity(data, body as SaveRequest);
                if (config.realtime) broadcastChange(config.realtime, ctx, { type: "change", table, id: entity.id, op: "save" });
                return jsonResponse({ entity });
            }
            case "/data/delete": {
                await authorize("delete", { table });
                const deleted = await deleteEntity(data, body as DeleteRequest);
                if (config.realtime) broadcastChange(config.realtime, ctx, { type: "change", table, id: deleted.id, op: "delete" });
                return jsonResponse({ ok: true });
            }
        }
    }

    if (route === "/realtime" && method === "GET") {
        if (!config.realtime) throw new HttpError(404, "realtime_disabled", "Realtime is not configured");
        if (request.headers.get("Upgrade") !== "websocket") throw new HttpError(426, "upgrade_required", "Expected a WebSocket upgrade");
        // WebSockets skip CORS: without this check any site could open one with the
        // editor's cookies and watch change notifications.
        const origin = request.headers.get("Origin");
        if (!origin || origin !== url.origin) throw new HttpError(403, "cross_site", "Cross-site WebSocket refused");
        const table = url.searchParams.get("table") ?? "";
        const data = await dataContext();
        if (!data.schema.tables.has(table) || !isExposed(data, table)) throw new HttpError(404, "unknown_table", `Unknown table "${table}"`);
        await authorize("read", { table });
        return connectRealtime(config.realtime, table);
    }

    if (route.startsWith("/storage/")) {
        if (!config.bucket) throw new HttpError(404, "storage_disabled", "File storage is not configured");
        const storage: StorageContext = { bucket: config.bucket, bucketName: config.bucketName ?? "default" };
        if (route === "/storage/list" && isRead) {
            await authorize("files:read", { key: url.searchParams.get("prefix") ?? "" });
            return listObjects(storage, url);
        }
        const key = validateKey(url.searchParams.get("key"));
        if (route === "/storage/metadata" && isRead) {
            await authorize("files:read", { key });
            return objectMetadata(storage, key);
        }
        if (route === "/storage/object") {
            if (isRead) {
                await authorize("files:read", { key });
                return downloadObject(storage, key);
            }
            if (method === "PUT") {
                await authorize("files:write", { key });
                return uploadObject(storage, request, key);
            }
            if (method === "DELETE") {
                await authorize("files:delete", { key });
                return deleteObject(storage, key);
            }
        }
    }

    throw new HttpError(404, "not_found", `No route for ${method} ${route}`);
}

/**
 * State-changing requests must come from the FireCMS client: it sends
 * `x-firecms-client`, which a cross-site form or image cannot, and browsers refuse to
 * send it cross-origin without a CORS preflight this API never grants.
 */
function assertNotCrossSite(request: Request, url: URL) {
    if (!request.headers.get("x-firecms-client")) {
        throw new HttpError(403, "missing_client_header", "Missing x-firecms-client header");
    }
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) {
        throw new HttpError(403, "cross_site", "Cross-site request refused");
    }
}

async function readJson(request: Request): Promise<unknown> {
    try {
        return await request.json();
    } catch {
        throw new HttpError(400, "invalid_json", "Request body must be JSON");
    }
}
