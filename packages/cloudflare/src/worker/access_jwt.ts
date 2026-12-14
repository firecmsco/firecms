/**
 * Verification of Cloudflare Access JWTs with WebCrypto, no dependencies.
 *
 * Follows https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/
 * Only RS256 is accepted (what Access issues), so `alg: none` and HMAC key confusion
 * are rejected before any key is looked up.
 */

import { trimTrailingSlashes } from "../shared/strings.js";

export interface AccessClaims {
    aud: string | string[];
    email?: string;
    sub: string;
    iss: string;
    exp: number;
    nbf?: number;
    iat?: number;
    type?: string;
    common_name?: string;
    [key: string]: unknown;
}

export interface VerifyOptions {
    /** e.g. `myteam.cloudflareaccess.com`, with or without `https://` */
    teamDomain: string;
    /** Application AUD tag(s). The token must carry at least one. */
    audience: string | string[];
    /** Injected in tests. */
    fetcher?: typeof fetch;
    /** Injected in tests, seconds. */
    now?: number;
}

const CLOCK_SKEW_SECONDS = 60;
const KEYS_TTL_MS = 10 * 60_000;
const MIN_REFETCH_INTERVAL_MS = 30_000;

const keyCache = new Map<string, { keys: Map<string, CryptoKey>, fetchedAt: number }>();

export class AccessJwtError extends Error {
}

export function normalizeTeamDomain(teamDomain: string): string {
    return trimTrailingSlashes(teamDomain.replace(/^https?:\/\//, ""));
}

export async function verifyAccessJwt(token: string, options: VerifyOptions): Promise<AccessClaims> {
    const parts = token.split(".");
    if (parts.length !== 3) throw new AccessJwtError("Malformed token");
    const [encodedHeader, encodedPayload, encodedSignature] = parts;

    const header = parseJson(encodedHeader) as { alg?: string, kid?: string };
    if (header.alg !== "RS256") throw new AccessJwtError(`Unsupported alg ${String(header.alg)}`);
    if (typeof header.kid !== "string") throw new AccessJwtError("Missing kid");

    const team = normalizeTeamDomain(options.teamDomain);
    const key = await getKey(team, header.kid, options.fetcher ?? fetch);

    const valid = await crypto.subtle.verify(
        "RSASSA-PKCS1-v1_5",
        key,
        base64UrlDecode(encodedSignature),
        new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`)
    );
    if (!valid) throw new AccessJwtError("Bad signature");

    const claims = parseJson(encodedPayload) as AccessClaims;
    const now = options.now ?? Math.floor(Date.now() / 1000);

    if (claims.iss !== `https://${team}`) throw new AccessJwtError("Wrong issuer");
    const tokenAudiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    const expected = Array.isArray(options.audience) ? options.audience : [options.audience];
    if (!tokenAudiences.some(a => expected.includes(a))) throw new AccessJwtError("Wrong audience");
    if (typeof claims.exp !== "number" || claims.exp < now - CLOCK_SKEW_SECONDS) throw new AccessJwtError("Expired");
    if (typeof claims.nbf === "number" && claims.nbf > now + CLOCK_SKEW_SECONDS) throw new AccessJwtError("Not yet valid");

    return claims;
}

async function getKey(team: string, kid: string, fetcher: typeof fetch): Promise<CryptoKey> {
    const cached = keyCache.get(team);
    const age = cached ? Date.now() - cached.fetchedAt : Infinity;
    if (cached && age < KEYS_TTL_MS && cached.keys.has(kid)) return cached.keys.get(kid)!;
    // An unknown kid usually means Access rotated its keys; refetch, but not on every request.
    if (cached && age < MIN_REFETCH_INTERVAL_MS) {
        const key = cached.keys.get(kid);
        if (key) return key;
        throw new AccessJwtError("Unknown signing key");
    }

    const response = await fetcher(`https://${team}/cdn-cgi/access/certs`);
    if (!response.ok) throw new AccessJwtError(`Could not fetch Access certs: HTTP ${response.status}`);
    const body = await response.json() as { keys?: (JsonWebKey & { kid?: string })[] };

    const keys = new Map<string, CryptoKey>();
    for (const jwk of body.keys ?? []) {
        if (!jwk.kid || jwk.kty !== "RSA") continue;
        keys.set(jwk.kid, await crypto.subtle.importKey(
            "jwk",
            jwk,
            { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
            false,
            ["verify"]
        ));
    }
    keyCache.set(team, { keys, fetchedAt: Date.now() });

    const key = keys.get(kid);
    if (!key) throw new AccessJwtError("Unknown signing key");
    return key;
}

/** Test hook. */
export function clearAccessKeyCache() {
    keyCache.clear();
}

function parseJson(segment: string): unknown {
    try {
        return JSON.parse(new TextDecoder().decode(base64UrlDecode(segment)));
    } catch {
        throw new AccessJwtError("Malformed token");
    }
}

function base64UrlDecode(input: string): Uint8Array<ArrayBuffer> {
    const base64 = input.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(input.length / 4) * 4, "=");
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}
