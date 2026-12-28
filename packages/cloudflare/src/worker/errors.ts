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
    // Read `message` structurally: errors thrown across realms fail `instanceof Error`.
    const message = typeof (error as { message?: unknown })?.message === "string" ? (error as { message: string }).message : "";
    const constraint = describeConstraintError(message);
    if (constraint) {
        return jsonResponse({ error: { message: constraint.message, code: constraint.code } }, constraint.status);
    }
    // The client gets a fixed message: driver errors can carry SQL, internals or stack
    // details. The log keeps the message only, never values: rows may hold sensitive data.
    console.error("[firecms] request failed:", message || "non-Error thrown");
    return jsonResponse({ error: { message: "Internal error. The Worker logs have the details.", code: "internal" } }, 500);
}

/**
 * Constraint failures are the editor's problem to fix, not a server fault, so they
 * surface as 4xx naming the columns involved ("products.slug"). The message is rebuilt
 * from fixed text and column names, not passed through.
 */
function describeConstraintError(message: string): { status: number, code: string, message: string } | undefined {
    const columns = /constraint failed: ([A-Za-z0-9_.]+(?:, [A-Za-z0-9_.]+)*)/.exec(message)?.[1];
    const on = columns ? ` (${columns})` : "";
    if (/UNIQUE constraint failed/i.test(message)) {
        return { status: 409, code: "unique_violation", message: `Another entry already has this value${on}` };
    }
    if (/FOREIGN KEY constraint failed/i.test(message)) {
        return { status: 409, code: "foreign_key_violation", message: "A referenced entry does not exist, or other entries still point to this one" };
    }
    if (/NOT NULL constraint failed/i.test(message)) {
        return { status: 400, code: "not_null_violation", message: `A required value is missing${on}` };
    }
    if (/CHECK constraint failed/i.test(message)) {
        return { status: 400, code: "check_violation", message: "A value does not meet a CHECK constraint of the table" };
    }
    return undefined;
}
