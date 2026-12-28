import { RealtimeChange } from "../shared/wire.js";
import { DurableObjectNamespaceLike, DurableObjectStateLike, ExecutionContextLike } from "./cf_types.js";

/**
 * The DO is never reachable from the internet directly: the Worker builds these
 * requests itself, so a client cannot ask a DO to broadcast.
 */
const CONNECT_URL = "https://firecms-realtime.internal/connect";
const BROADCAST_URL = "https://firecms-realtime.internal/broadcast";

function stubFor(namespace: DurableObjectNamespaceLike, table: string) {
    return namespace.get(namespace.idFromName(`table:${table}`));
}

export function connectRealtime(namespace: DurableObjectNamespaceLike, table: string): Promise<Response> {
    return stubFor(namespace, table).fetch(CONNECT_URL, { headers: { Upgrade: "websocket" } });
}

export function broadcastChange(namespace: DurableObjectNamespaceLike, ctx: ExecutionContextLike | undefined, change: RealtimeChange) {
    const promise = stubFor(namespace, change.table)
        .fetch(BROADCAST_URL, { method: "POST", body: JSON.stringify(change) })
        .catch(e => console.error("[firecms] realtime broadcast failed:", e instanceof Error ? e.message : e));
    if (ctx) ctx.waitUntil(promise);
}

/**
 * One instance per table. Holds the WebSockets of every editor watching that table and
 * tells them when a row changed; clients then refetch what they show.
 *
 * Uses the WebSocket Hibernation API, so idle connections do not keep it in memory.
 * Export it from your Worker and bind it in wrangler config:
 *
 * ```jsonc
 * "durable_objects": { "bindings": [{ "name": "FIRECMS_REALTIME", "class_name": "FireCMSRealtime" }] },
 * "migrations": [{ "tag": "v1", "new_sqlite_classes": ["FireCMSRealtime"] }]
 * ```
 */
export class FireCMSRealtime {
    private readonly state: DurableObjectStateLike;

    constructor(state: DurableObjectStateLike, _env: unknown) {
        this.state = state;
        const Pair = (globalThis as any).WebSocketRequestResponsePair;
        if (Pair && state.setWebSocketAutoResponse) {
            // Keepalive pings answered without waking the object.
            state.setWebSocketAutoResponse(new Pair("ping", "pong"));
        }
    }

    async fetch(request: Request): Promise<Response> {
        const url = new URL(request.url);
        if (url.pathname === "/broadcast" && request.method === "POST") {
            const message = await request.text();
            const sockets = this.state.getWebSockets();
            for (const ws of sockets) {
                try {
                    ws.send(message);
                } catch {
                    // A socket closing mid-send is not an error worth surfacing.
                }
            }
            return new Response(JSON.stringify({ delivered: sockets.length }), { headers: { "content-type": "application/json" } });
        }
        if (url.pathname === "/connect" && request.headers.get("Upgrade") === "websocket") {
            const WebSocketPairCtor = (globalThis as any).WebSocketPair;
            const pair = new WebSocketPairCtor();
            const client: WebSocket = pair[0];
            const server: WebSocket = pair[1];
            this.state.acceptWebSocket(server);
            return new Response(null, { status: 101, webSocket: client } as ResponseInit);
        }
        return new Response("Not found", { status: 404 });
    }

    async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
        // Clients only listen. Answer pings from runtimes without auto-response.
        if (message === "ping") ws.send("pong");
    }

    async webSocketClose(ws: WebSocket, code: number, reason: string) {
        try {
            ws.close(code === 1005 ? 1000 : code, reason);
        } catch {
            // Already closed.
        }
    }

    async webSocketError(ws: WebSocket) {
        try {
            ws.close(1011, "error");
        } catch {
            // Already closed.
        }
    }
}
