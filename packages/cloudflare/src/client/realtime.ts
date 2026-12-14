import { RealtimeChange } from "../shared/wire.js";
import { ApiClient } from "./api.js";

export interface RealtimeOptions {
    /** Set to false to turn realtime off: views load once and refresh on your own saves. */
    enabled?: boolean;
    /**
     * Refresh interval, in ms, used when WebSockets are unavailable (no Durable Object
     * bound, or Worker-level Access blocking upgrades). Defaults to 15000.
     */
    pollingInterval?: number;
}

export type ChangeListener = (change?: RealtimeChange) => void;

export interface RealtimeClient {
    subscribe(table: string, listener: ChangeListener): () => void;
    /** Tell local listeners about a write this tab made, without waiting for the server. */
    notifyLocal(change: RealtimeChange): void;
    close(): void;
}

interface Channel {
    listeners: Set<ChangeListener>;
    socket?: WebSocket;
    failures: number;
    everOpened: boolean;
    retryTimer?: ReturnType<typeof setTimeout>;
    pollTimer?: ReturnType<typeof setInterval>;
    pingTimer?: ReturnType<typeof setInterval>;
    closed: boolean;
}

const FAILURES_BEFORE_POLLING = 3;
const MAX_RETRY_MS = 60_000;
const PING_MS = 30_000;

/**
 * One WebSocket per watched table, shared by every view of it. Falls back to polling
 * after repeated failures and keeps retrying the socket in the background.
 */
export function createRealtimeClient(api: ApiClient, options: RealtimeOptions = {}): RealtimeClient {
    const enabled = options.enabled ?? true;
    const pollingInterval = options.pollingInterval ?? 15_000;
    const channels = new Map<string, Channel>();

    const emit = (channel: Channel, change?: RealtimeChange) => {
        for (const listener of [...channel.listeners]) listener(change);
    };

    const startPolling = (channel: Channel) => {
        if (channel.pollTimer || channel.closed) return;
        channel.pollTimer = setInterval(() => emit(channel), pollingInterval);
    };

    const stopPolling = (channel: Channel) => {
        if (channel.pollTimer) clearInterval(channel.pollTimer);
        channel.pollTimer = undefined;
    };

    const socketUrl = (table: string) => {
        const url = new URL(api.url(`/realtime?table=${encodeURIComponent(table)}`), window.location.href);
        url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
        return url.toString();
    };

    const connect = (table: string, channel: Channel) => {
        if (channel.closed) return;
        if (typeof WebSocket === "undefined") {
            startPolling(channel);
            return;
        }
        let socket: WebSocket;
        try {
            socket = new WebSocket(socketUrl(table));
        } catch {
            startPolling(channel);
            return;
        }
        channel.socket = socket;

        socket.onopen = () => {
            const reconnected = channel.everOpened || channel.failures > 0;
            channel.failures = 0;
            channel.everOpened = true;
            stopPolling(channel);
            channel.pingTimer = setInterval(() => socket.readyState === WebSocket.OPEN && socket.send("ping"), PING_MS);
            // Changes made while disconnected were not delivered: refresh once.
            if (reconnected) emit(channel);
        };
        socket.onmessage = (event) => {
            if (event.data === "pong") return;
            try {
                const change = JSON.parse(String(event.data)) as RealtimeChange;
                if (change?.type === "change") emit(channel, change);
            } catch {
                // Ignore anything that is not a change message.
            }
        };
        socket.onclose = () => {
            if (channel.pingTimer) clearInterval(channel.pingTimer);
            channel.socket = undefined;
            if (channel.closed) return;
            channel.failures++;
            if (channel.failures >= FAILURES_BEFORE_POLLING) startPolling(channel);
            const delay = Math.min(MAX_RETRY_MS, 1000 * 2 ** Math.min(channel.failures, 6));
            channel.retryTimer = setTimeout(() => connect(table, channel), delay);
        };
    };

    const closeChannel = (table: string, channel: Channel) => {
        channel.closed = true;
        stopPolling(channel);
        if (channel.retryTimer) clearTimeout(channel.retryTimer);
        if (channel.pingTimer) clearInterval(channel.pingTimer);
        channel.socket?.close(1000);
        channels.delete(table);
    };

    return {
        subscribe(table, listener) {
            let channel = channels.get(table);
            if (!channel) {
                channel = { listeners: new Set(), failures: 0, everOpened: false, closed: false };
                channels.set(table, channel);
                if (enabled) connect(table, channel);
            }
            channel.listeners.add(listener);
            const current = channel;
            return () => {
                current.listeners.delete(listener);
                if (current.listeners.size === 0) closeChannel(table, current);
            };
        },
        notifyLocal(change) {
            const channel = channels.get(change.table);
            if (channel) emit(channel, change);
        },
        close() {
            for (const [table, channel] of [...channels]) closeChannel(table, channel);
        }
    };
}
