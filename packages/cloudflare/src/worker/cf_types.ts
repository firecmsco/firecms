/**
 * The small slice of the Cloudflare runtime API this package uses, typed structurally.
 *
 * Declared here instead of depending on `@cloudflare/workers-types` so the published
 * declarations do not force a particular workers-types version on users: their own
 * `env.DB`, `env.BUCKET` and Durable Object namespace satisfy these shapes.
 */

export interface D1Result<T = Record<string, unknown>> {
    results: T[];
    success: boolean;
    meta?: Record<string, unknown>;
}

export interface D1PreparedStatementLike {
    bind(...values: unknown[]): D1PreparedStatementLike;
    first<T = Record<string, unknown>>(column?: string): Promise<T | null>;
    all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
    run<T = Record<string, unknown>>(): Promise<D1Result<T>>;
}

export interface D1DatabaseLike {
    prepare(query: string): D1PreparedStatementLike;
    batch<T = Record<string, unknown>>(statements: D1PreparedStatementLike[]): Promise<D1Result<T>[]>;
}

export interface R2HTTPMetadataLike {
    contentType?: string;
    contentDisposition?: string;
    cacheControl?: string;
}

export interface R2ObjectLike {
    key: string;
    size: number;
    etag: string;
    httpEtag: string;
    uploaded: Date;
    httpMetadata?: R2HTTPMetadataLike;
    customMetadata?: Record<string, string>;
}

export interface R2ObjectBodyLike extends R2ObjectLike {
    body: ReadableStream;
}

export interface R2ListOptionsLike {
    prefix?: string;
    delimiter?: string;
    cursor?: string;
    limit?: number;
    include?: ("httpMetadata" | "customMetadata")[];
}

export interface R2ObjectsLike {
    objects: R2ObjectLike[];
    delimitedPrefixes: string[];
    truncated: boolean;
    cursor?: string;
}

export interface R2BucketLike {
    head(key: string): Promise<R2ObjectLike | null>;
    get(key: string): Promise<R2ObjectBodyLike | null>;
    put(key: string, value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob | null, options?: {
        httpMetadata?: R2HTTPMetadataLike;
        customMetadata?: Record<string, string>;
    }): Promise<R2ObjectLike | null>;
    delete(keys: string | string[]): Promise<void>;
    list(options?: R2ListOptionsLike): Promise<R2ObjectsLike>;
}

export interface DurableObjectStubLike {
    fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

export interface DurableObjectIdLike {
    toString(): string;
}

export interface DurableObjectNamespaceLike {
    idFromName(name: string): DurableObjectIdLike;
    get(id: DurableObjectIdLike): DurableObjectStubLike;
}

export interface ExecutionContextLike {
    waitUntil(promise: Promise<unknown>): void;
}

export interface DurableObjectStateLike {
    acceptWebSocket(ws: WebSocket, tags?: string[]): void;
    getWebSockets(tag?: string): WebSocket[];
    setWebSocketAutoResponse?(pair: unknown): void;
}
