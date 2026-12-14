import { afterEach, beforeAll, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { cloudflareAccess } from "../src/worker/auth";
import { clearAccessKeyCache } from "../src/worker/access_jwt";

const TEAM = "myteam.cloudflareaccess.com";
const AUD = "aud-tag-123";

let privateKey: CryptoKey;
let jwks: { keys: JsonWebKey[] };
let certFetches = 0;

const fetcher = (async (url: string) => {
    certFetches++;
    expect(url).toBe(`https://${TEAM}/cdn-cgi/access/certs`);
    return new Response(JSON.stringify(jwks));
}) as unknown as typeof fetch;

const b64url = (data: Uint8Array | string) =>
    Buffer.from(typeof data === "string" ? data : data).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function sign(claims: Record<string, unknown>, header: Record<string, unknown> = { alg: "RS256", kid: "k1" }) {
    const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
    const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(input)));
    return `${input}.${b64url(signature)}`;
}

const now = () => Math.floor(Date.now() / 1000);
const goodClaims = () => ({ iss: `https://${TEAM}`, aud: [AUD], sub: "user-sub", email: "ana@example.com", exp: now() + 300, nbf: now() - 10 });

const request = (headers: Record<string, string> = {}, host = "cms.example.com") =>
    new Request(`https://${host}/api/firecms/me`, { headers });

beforeAll(async () => {
    const pair = await crypto.subtle.generateKey(
        { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
        true,
        ["sign", "verify"]
    );
    privateKey = pair.privateKey;
    const publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
    jwks = { keys: [{ ...publicJwk, kid: "k1", alg: "RS256" } as JsonWebKey] };
});

beforeEach(() => {
    clearAccessKeyCache();
    certFetches = 0;
    // Rejections are logged on purpose; keep test output readable.
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => jest.restoreAllMocks());

describe("cloudflareAccess", () => {
    const auth = cloudflareAccess({ teamDomain: TEAM, audience: AUD, fetcher });

    it("accepts a valid Access JWT from the header", async () => {
        const user = await auth(request({ "Cf-Access-Jwt-Assertion": await sign(goodClaims()) }), {});
        expect(user).toEqual({ uid: "user-sub", email: "ana@example.com", displayName: "ana@example.com", roles: ["admin"] });
    });

    it("falls back to the CF_Authorization cookie", async () => {
        const token = await sign(goodClaims());
        const user = await auth(request({ Cookie: `other=1; CF_Authorization=${token}` }), {});
        expect(user?.email).toBe("ana@example.com");
    });

    it("caches signing keys", async () => {
        const token = await sign(goodClaims());
        await auth(request({ "Cf-Access-Jwt-Assertion": token }), {});
        await auth(request({ "Cf-Access-Jwt-Assertion": token }), {});
        expect(certFetches).toBe(1);
    });

    it.each([
        ["wrong audience", { aud: ["other"] }],
        ["wrong issuer", { iss: "https://evil.cloudflareaccess.com" }],
        ["expired", { exp: Math.floor(Date.now() / 1000) - 3600 }],
        ["not yet valid", { nbf: Math.floor(Date.now() / 1000) + 3600 }]
    ])("rejects a token with %s", async (_, override) => {
        const token = await sign({ ...goodClaims(), ...override });
        expect(await auth(request({ "Cf-Access-Jwt-Assertion": token }), {})).toBeNull();
    });

    it("rejects alg none and tampered payloads", async () => {
        const unsigned = `${b64url(JSON.stringify({ alg: "none", kid: "k1" }))}.${b64url(JSON.stringify(goodClaims()))}.`;
        expect(await auth(request({ "Cf-Access-Jwt-Assertion": unsigned }), {})).toBeNull();

        const [h, , s] = (await sign(goodClaims())).split(".");
        const forged = `${h}.${b64url(JSON.stringify({ ...goodClaims(), email: "boss@example.com" }))}.${s}`;
        expect(await auth(request({ "Cf-Access-Jwt-Assertion": forged }), {})).toBeNull();
    });

    it("returns null without a token", async () => {
        expect(await auth(request(), {})).toBeNull();
    });

    it("reads team and audience from env vars", async () => {
        const fromEnv = cloudflareAccess({ fetcher });
        const env = { CF_ACCESS_TEAM_DOMAIN: TEAM, CF_ACCESS_AUD: AUD };
        const user = await fromEnv(request({ "Cf-Access-Jwt-Assertion": await sign(goodClaims()) }), env);
        expect(user?.uid).toBe("user-sub");
    });

    it("fails closed when Access is not configured", async () => {
        await expect(cloudflareAccess({ fetcher })(request(), {})).rejects.toThrow(/not configured/);
    });

    it("maps roles with the roles option", async () => {
        const withRoles = cloudflareAccess({ teamDomain: TEAM, audience: AUD, fetcher, roles: ({ email }) => email === "ana@example.com" ? ["editor"] : [] });
        const user = await withRoles(request({ "Cf-Access-Jwt-Assertion": await sign(goodClaims()) }), {});
        expect(user?.roles).toEqual(["editor"]);
    });
});

describe("local dev user", () => {
    const auth = cloudflareAccess({ fetcher });

    it("signs in as FIRECMS_DEV_USER on localhost", async () => {
        const user = await auth(request({}, "localhost:5173"), { FIRECMS_DEV_USER: "dev@example.com" });
        expect(user).toMatchObject({ email: "dev@example.com", roles: ["admin"] });
    });

    it("is ignored on any other host", async () => {
        const env = { FIRECMS_DEV_USER: "dev@example.com", CF_ACCESS_TEAM_DOMAIN: TEAM, CF_ACCESS_AUD: AUD };
        expect(await auth(request({}, "cms.example.com"), env)).toBeNull();
    });

    it("does not open a deployed Worker that has no Access config", async () => {
        await expect(auth(request({}, "cms.example.com"), { FIRECMS_DEV_USER: "dev@example.com" })).rejects.toThrow(/not configured/);
    });
});
