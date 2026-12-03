export class HttpError extends Error {
    readonly status: number;
    readonly code: string;

    constructor(status: number, code: string, message: string) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

export function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
            ...headers
        }
    });
}

export function errorResponse(error: unknown): Response {
    if (error instanceof HttpError) {
        return jsonResponse({ error: { message: error.message, code: error.code } }, error.status);
    }
    const message = error instanceof Error ? error.message : String(error);
    const sqlite = classifySqliteError(message);
    if (sqlite) {
        return jsonResponse({ error: { message, code: sqlite.code } }, sqlite.status);
    }
    // Message only, never values: rows in these tables may hold sensitive data.
    console.error("[firecms] request failed:", message);
    return jsonResponse({ error: { message, code: "internal" } }, 500);
}

/**
 * Constraint failures are the editor's problem to fix, not a server fault, so they
 * surface as 4xx with SQLite's own message ("UNIQUE constraint failed: products.slug").
 */
function classifySqliteError(message: string): { status: number, code: string } | undefined {
    if (/UNIQUE constraint failed/i.test(message)) return { status: 409, code: "unique_violation" };
    if (/FOREIGN KEY constraint failed/i.test(message)) return { status: 409, code: "foreign_key_violation" };
    if (/NOT NULL constraint failed/i.test(message)) return { status: 400, code: "not_null_violation" };
    if (/CHECK constraint failed/i.test(message)) return { status: 400, code: "check_violation" };
    return undefined;
}
