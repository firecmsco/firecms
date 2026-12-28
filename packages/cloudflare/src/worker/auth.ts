import { WireUser } from "../shared/wire.js";
import { AccessClaims, AccessJwtError, verifyAccessJwt } from "./access_jwt.js";
import { HttpError } from "./errors.js";

export type AuthenticatedUser = WireUser;

/**
 * Decides who is making a request. Return `null` for "not signed in" (401).
 * Plug in your own to use something other than Cloudflare Access.
 */
export type Authenticator<Env = any> = (request: Request, env: Env) => Promise<AuthenticatedUser | null>;

export interface CloudflareAccessOptions {
    /**
     * Your Zero Trust team domain, e.g. `myteam.cloudflareaccess.com`.
     * Defaults to the `CF_ACCESS_TEAM_DOMAIN` variable.
     */
    teamDomain?: string;
    /**
     * The Access application's AUD tag (Zero Trust → Access → Applications → your app).
     * Defaults to the `CF_ACCESS_AUD` variable.
     */
    audience?: string | string[];
    /**
     * FireCMS role ids for a signed-in identity. Defaults to `["admin"]` for everyone
     * Access lets through: Access policies decide who gets in at all.
     */
    roles?: (identity: { email: string | null, uid: string, claims?: AccessClaims }) => string[] | Promise<string[]>;
    /**
     * Name of the variable holding a fake signed-in email for local development.
     * Defaults to `FIRECMS_DEV_USER`. Honoured only for requests to localhost, so it
     * cannot open a deployed Worker even if it leaks into production config.
     */
    devUserVariable?: string;
    /** Injected in tests. */
    fetcher?: typeof fetch;
}

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export function isLocalRequest(request: Request): boolean {
    return LOCAL_HOSTNAMES.has(new URL(request.url).hostname);
}

/**
 * Authenticate with Cloudflare Access. Put an Access application in front of the
 * Worker's hostname; this verifies the JWT Access adds to every request it lets through.
 */
export function cloudflareAccess(options: CloudflareAccessOptions = {}): Authenticator {
    const devUserVariable = options.devUserVariable ?? "FIRECMS_DEV_USER";
    const rolesFor = options.roles ?? (() => ["admin"]);

    return async (request, env) => {
        const devUser = env?.[devUserVariable];
        if (typeof devUser === "string" && devUser) {
            if (isLocalRequest(request)) {
                const uid = `dev:${devUser}`;
                return {
                    uid,
                    email: devUser,
                    displayName: devUser,
                    roles: await rolesFor({ email: devUser, uid })
                };
            }
            console.warn(`[firecms] ${devUserVariable} is set but ignored: the request is not to localhost. Remove it from deployed config.`);
        }

        const teamDomain = options.teamDomain ?? env?.CF_ACCESS_TEAM_DOMAIN;
        const audience = options.audience ?? env?.CF_ACCESS_AUD;
        if (!teamDomain || !audience) {
            throw new HttpError(500, "access_not_configured",
                `Cloudflare Access is not configured. Set CF_ACCESS_TEAM_DOMAIN and CF_ACCESS_AUD${isLocalRequest(request) ? `, or ${devUserVariable} for local development` : ""}.`);
        }

        const token = request.headers.get("Cf-Access-Jwt-Assertion") ?? readCookie(request, "CF_Authorization");
        if (!token) return null;

        let claims: AccessClaims;
        try {
            claims = await verifyAccessJwt(token, { teamDomain, audience, fetcher: options.fetcher });
        } catch (e) {
            if (e instanceof AccessJwtError) {
                console.warn("[firecms] rejected Access token:", e.message);
                return null;
            }
            throw e;
        }

        const email = typeof claims.email === "string" && claims.email ? claims.email : null;
        // Service tokens carry no email or sub, only the client id as common_name.
        const uid = claims.sub || claims.common_name || "";
        if (!uid) return null;
        return {
            uid,
            email,
            displayName: email ?? claims.common_name ?? null,
            roles: await rolesFor({ email, uid, claims })
        };
    };
}

function readCookie(request: Request, name: string): string | null {
    const header = request.headers.get("Cookie");
    if (!header) return null;
    for (const part of header.split(";")) {
        const [key, ...rest] = part.trim().split("=");
        if (key === name) return rest.join("=");
    }
    return null;
}
