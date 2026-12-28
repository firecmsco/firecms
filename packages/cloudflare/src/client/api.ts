import { DEFAULT_BASE_PATH, WireError } from "../shared/wire.js";
import { trimTrailingSlashes } from "../shared/strings.js";

export class FireCMSApiError extends Error {
    readonly status: number;
    readonly code: string;

    constructor(message: string, status: number, code: string) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

export interface ApiClient {
    readonly baseUrl: string;
    url(route: string): string;
    get<T>(route: string): Promise<T>;
    post<T>(route: string, body: unknown): Promise<T>;
    request(route: string, init: RequestInit): Promise<Response>;
}

/**
 * Header the Worker requires on every state-changing request. Cross-site pages cannot
 * send it without a CORS preflight, which the Worker never grants.
 */
export const CLIENT_HEADER = { "x-firecms-client": "firecms-cloudflare" };

export function createApiClient(baseUrl: string = DEFAULT_BASE_PATH): ApiClient {
    const base = trimTrailingSlashes(baseUrl);
    const url = (route: string) => base + route;

    const request = async (route: string, init: RequestInit): Promise<Response> => {
        const response = await fetch(url(route), {
            credentials: "same-origin",
            ...init,
            headers: { ...CLIENT_HEADER, ...(init.headers as Record<string, string> | undefined) }
        });
        if (!response.ok) throw await toError(response);
        return response;
    };

    return {
        baseUrl: base,
        url,
        request,
        get: async <T>(route: string) => (await request(route, { method: "GET" })).json() as Promise<T>,
        post: async <T>(route: string, body: unknown) => (await request(route, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body)
        })).json() as Promise<T>
    };
}

async function toError(response: Response): Promise<FireCMSApiError> {
    try {
        const body = await response.json() as WireError;
        if (body?.error?.message) return new FireCMSApiError(body.error.message, response.status, body.error.code);
    } catch {
        // Not JSON: Access login pages and proxies answer with HTML.
    }
    const hint = response.status === 401 || response.status === 403
        ? " Are you signed in through Cloudflare Access?"
        : "";
    return new FireCMSApiError(`FireCMS API request failed with HTTP ${response.status}.${hint}`, response.status, "http_" + response.status);
}
