import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { createFireCMSWorker, FireCMSWorkerConfig } from "../src/worker";
import { AuthenticatedUser } from "../src/worker/auth";
import { createTestD1, createTestR2, createTestRealtime } from "./shims";
import { TEST_SCHEMA } from "./fixtures";
import { invalidateSchema } from "../src/worker/schema";

const ORIGIN = "https://cms.example.com";
const USER: AuthenticatedUser = { uid: "u1", email: "editor@example.com", displayName: "Editor", roles: ["admin"] };

const date = (iso: string) => ({ __firecms_type: "date", value: iso });
const ref = (id: string, path: string) => ({ __firecms_type: "reference", id, path });

function setup(overrides: Partial<FireCMSWorkerConfig> = {}) {
    invalidateSchema("/api/firecms");
    const db = createTestD1();
    db.raw.exec(TEST_SCHEMA);
    const bucket = createTestR2();
    const realtime = createTestRealtime();
    let user: AuthenticatedUser | null = USER;
    const worker = createFireCMSWorker(() => ({
        db,
        bucket,
        bucketName: "media",
        realtime,
        auth: async () => user,
        tables: {
            secrets: { hidden: true },
            products: { dates: { released_at: "unix_seconds" } }
        },
        ...overrides
    }));

    const call = async (method: string, route: string, body?: unknown, headers: Record<string, string> = {}) => {
        const response = await worker.fetch(new Request(`${ORIGIN}/api/firecms${route}`, {
            method,
            headers: {
                "x-firecms-client": "test",
                ...(body !== undefined && typeof body !== "string" ? { "content-type": "application/json" } : {}),
                ...headers
            },
            body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body)
        }));
        const text = await response.text();
        let json: any;
        try {
            json = JSON.parse(text);
        } catch {
            json = text;
        }
        return { status: response.status, json, headers: response.headers };
    };

    const post = (route: string, body: unknown) => call("POST", route, body);

    return {
        db, bucket, realtime, call, post, worker,
        setUser: (u: AuthenticatedUser | null) => { user = u; }
    };
}

describe("auth and request guards", () => {
    it("returns the signed-in user", async () => {
        const { call } = setup();
        const res = await call("GET", "/me");
        expect(res.status).toBe(200);
        expect(res.json.user.email).toBe("editor@example.com");
    });

    it("answers 401 when the authenticator returns null", async () => {
        const t = setup();
        t.setUser(null);
        expect((await t.call("GET", "/me")).status).toBe(401);
        expect((await t.post("/data/query", { path: "products" })).status).toBe(401);
    });

    it("refuses writes without the client header", async () => {
        const { worker } = setup();
        const res = await worker.fetch(new Request(`${ORIGIN}/api/firecms/data/save`, {
            method: "POST",
            body: JSON.stringify({ path: "products", values: {}, status: "new" })
        }));
        expect(res.status).toBe(403);
    });

    it("refuses writes from another origin", async () => {
        const { call } = setup();
        const res = await call("POST", "/data/query", { path: "products" }, { Origin: "https://evil.example" });
        expect(res.status).toBe(403);
    });

    it("runs authorize with the action and table", async () => {
        const seen: string[] = [];
        const { post } = setup({
            authorize: ({ action, table }) => {
                seen.push(`${action}:${table}`);
                return action !== "delete";
            }
        });
        expect((await post("/data/query", { path: "products" })).status).toBe(200);
        expect((await post("/data/delete", { path: "products", entityId: "x" })).status).toBe(403);
        expect(seen).toEqual(["read:products", "delete:products"]);
    });

    it("leaves paths outside the base path alone", async () => {
        const { worker } = setup();
        expect(await worker.handle(new Request(`${ORIGIN}/other`), {})).toBeUndefined();
    });
});

describe("schema", () => {
    it("lists user tables with ids, foreign keys and search index", async () => {
        const { call } = setup();
        const { json } = await call("GET", "/schema");
        const names = json.tables.map((t: any) => t.name).sort();
        expect(names).toEqual(["categories", "notes", "product_locales", "products"]);

        const byName = Object.fromEntries(json.tables.map((t: any) => [t.name, t]));
        expect(byName.categories).toMatchObject({ idColumn: "id", idIsInteger: true });
        expect(byName.products).toMatchObject({ idColumn: "id", idIsInteger: false, ftsTable: "products_fts" });
        expect(byName.notes).toMatchObject({ idColumn: "rowid", idIsInteger: true });
        expect(byName.product_locales.foreignKeys).toEqual([{ from: "product_id", table: "products", to: "id" }]);
        expect(json.skipped).toEqual([{ name: "pairs", reason: "composite primary keys are not supported" }]);
    });

    it("hides tables marked hidden and those outside exposeTables", async () => {
        const { post } = setup({ exposeTables: ["products"] });
        expect((await post("/data/query", { path: "secrets" })).status).toBe(404);
        expect((await post("/data/query", { path: "categories" })).status).toBe(404);
        expect((await post("/data/query", { path: "products" })).status).toBe(200);
    });
});

describe("data", () => {
    let t: ReturnType<typeof setup>;

    beforeEach(async () => {
        t = setup();
        const shoes = await t.post("/data/save", { path: "categories", entityId: "3f2c9a1e-random", values: { name: "Shoes" }, status: "new" });
        expect(shoes.status).toBe(200);
        // A random client id is ignored for INTEGER PRIMARY KEY tables: SQLite assigns it.
        expect(shoes.json.entity.id).toBe("1");
        await t.post("/data/save", { path: "categories", values: { name: "Hats" }, status: "new" });

        await t.post("/data/save", {
            path: "products",
            entityId: "p1",
            status: "new",
            values: {
                name: "Red running shoe",
                slug: "red-running-shoe",
                price: 99.5,
                published: true,
                tags: ["shoes", "red"],
                metadata: { colour: "red", size: { eu: 42 } },
                category_id: ref("1", "categories"),
                created_at: date("2026-01-02T03:04:05.000Z"),
                released_at: date("2026-01-02T00:00:00.000Z")
            }
        });
        await t.post("/data/save", {
            path: "products",
            entityId: "p2",
            status: "new",
            values: { name: "Blue hat", slug: "blue-hat", price: 15, published: false, tags: ["hats"], category_id: ref("2", "categories") }
        });
        await t.post("/data/save", {
            path: "products",
            entityId: "p3",
            status: "new",
            values: { name: "Green running hat", slug: "green-hat", price: 25, published: true, tags: ["hats", "green"] }
        });
        t.realtime.messages.length = 0;
    });

    it("stores CMS values in plain columns", () => {
        const row = t.db.raw.prepare("SELECT * FROM products WHERE id = 'p1'").get() as any;
        expect(row.published).toBe(1);
        expect(JSON.parse(row.tags)).toEqual(["shoes", "red"]);
        expect(JSON.parse(row.metadata)).toEqual({ colour: "red", size: { eu: 42 } });
        expect(row.category_id).toBe(1);
        expect(row.created_at).toBe("2026-01-02T03:04:05.000Z");
        // tables.products.dates.released_at = "unix_seconds"
        expect(row.released_at).toBe(Date.parse("2026-01-02T00:00:00.000Z") / 1000);
    });

    it("fetches one entity", async () => {
        const { json } = await t.post("/data/get", { path: "products", entityId: "p1" });
        expect(json.entity).toMatchObject({ id: "p1", path: "products", pathSegments: ["products"] });
        expect(json.entity.values.name).toBe("Red running shoe");

        expect((await t.post("/data/get", { path: "products", entityId: "nope" })).json.entity).toBeNull();
        expect((await t.post("/data/get", { path: "categories", entityId: "not-a-number" })).json.entity).toBeNull();
    });

    it("filters, sorts and limits", async () => {
        const ids = async (body: object) => (await t.post("/data/query", { path: "products", ...body })).json.entities.map((e: any) => e.id);

        expect(await ids({ filter: { published: ["==", true] } })).toEqual(["p1", "p3"]);
        expect(await ids({ filter: { price: [">", 20] }, orderBy: "price", order: "desc" })).toEqual(["p1", "p3"]);
        expect(await ids({ filter: { id: ["in", ["p2", "p3"]] } })).toEqual(["p2", "p3"]);
        expect(await ids({ filter: { tags: ["array-contains", "hats"] } })).toEqual(["p2", "p3"]);
        expect(await ids({ filter: { tags: ["array-contains-any", ["red", "green"]] } })).toEqual(["p1", "p3"]);
        expect(await ids({ filter: { "metadata.colour": ["==", "red"] } })).toEqual(["p1"]);
        expect(await ids({ filter: { category_id: ["==", ref("2", "categories")] } })).toEqual(["p2"]);
        expect(await ids({ filter: { created_at: [">=", date("2026-01-01T00:00:00.000Z")] } })).toEqual(["p1"]);
        expect(await ids({ filter: { category_id: ["==", null] } })).toEqual(["p3"]);
        expect(await ids({ orderBy: "name", limit: 2 })).toEqual(["p2", "p3"]);
    });

    it("counts with the same filters", async () => {
        expect((await t.post("/data/count", { path: "products", filter: { published: ["==", true] } })).json.count).toBe(2);
        expect((await t.post("/data/count", { path: "categories" })).json.count).toBe(2);
    });

    it("searches with FTS5 when the table has an index", async () => {
        const ids = async (searchString: string) => (await t.post("/data/query", { path: "products", searchString })).json.entities.map((e: any) => e.id);
        expect(await ids("runn")).toEqual(["p1", "p3"]);
        expect(await ids("running hat")).toEqual(["p3"]);
        // Quotes and FTS syntax in user input are matched literally, not parsed.
        expect(await ids("\"run* OR")).toEqual([]);
    });

    it("searches with LIKE when there is no index", async () => {
        const res = await t.post("/data/query", { path: "categories", searchString: "ha" });
        expect(res.json.entities.map((e: any) => e.values.name)).toEqual(["Hats"]);
        const wildcard = await t.post("/data/query", { path: "categories", searchString: "%" });
        expect(wildcard.json.entities).toEqual([]);
    });

    it("updates only the given columns and broadcasts the change", async () => {
        const res = await t.post("/data/save", { path: "products", entityId: "p2", status: "existing", values: { price: 17 } });
        expect(res.status).toBe(200);
        expect(res.json.entity.values).toMatchObject({ name: "Blue hat", price: 17 });
        expect(t.realtime.messages).toEqual([{ type: "change", table: "products", id: "p2", op: "save" }]);
    });

    it("answers 404 when updating a missing entity", async () => {
        const res = await t.post("/data/save", { path: "products", entityId: "nope", status: "existing", values: { price: 1 } });
        expect(res.status).toBe(404);
    });

    it("rejects properties with no column instead of dropping them", async () => {
        const res = await t.post("/data/save", { path: "products", entityId: "p1", status: "existing", values: { colour: "red" } });
        expect(res.status).toBe(400);
        expect(res.json.error.message).toContain("\"colour\"");
    });

    it("reports constraint failures as conflicts", async () => {
        const res = await t.post("/data/save", { path: "products", entityId: "p9", status: "new", values: { name: "Dup", slug: "blue-hat" } });
        expect(res.status).toBe(409);
        expect(res.json.error.code).toBe("unique_violation");
        expect(res.json.error.message).toBe("Another entry already has this value (products.slug)");
    });

    it("hides unexpected error text from the client", async () => {
        jest.spyOn(console, "error").mockImplementation(() => undefined);
        invalidateSchema("/api/firecms");
        const broken = createFireCMSWorker(() => ({
            db: {
                prepare: () => { throw new Error("near \"SELEC\": syntax error at secret_table"); },
                batch: async () => []
            },
            auth: async () => USER
        }));
        const res = await broken.fetch(new Request(`${ORIGIN}/api/firecms/schema`));
        expect(res.status).toBe(500);
        const body = await res.json() as any;
        expect(body.error.code).toBe("internal");
        expect(JSON.stringify(body)).not.toContain("secret_table");
        jest.restoreAllMocks();
    });

    it("checks unique values, excluding the entity itself", async () => {
        const unique = async (value: string, entityId?: string) =>
            (await t.post("/data/unique", { path: "products", field: "slug", value, entityId })).json.unique;
        expect(await unique("blue-hat")).toBe(false);
        expect(await unique("blue-hat", "p2")).toBe(true);
        expect(await unique("brand-new")).toBe(true);
    });

    it("maps subcollections to child tables through the foreign key", async () => {
        const saved = await t.post("/data/save", {
            path: "products/p1/product_locales",
            entityId: "es",
            status: "new",
            values: { locale: "es", title: "Zapatilla" }
        });
        expect(saved.status).toBe(200);
        expect(saved.json.entity).toMatchObject({ id: "es", path: "products/p1/product_locales" });
        expect(saved.json.entity.values.product_id).toBe("p1");

        await t.post("/data/save", { path: "products/p2/product_locales", entityId: "fr", status: "new", values: { locale: "fr" } });

        const forP1 = await t.post("/data/query", { path: "products/p1/product_locales" });
        expect(forP1.json.entities.map((e: any) => e.id)).toEqual(["es"]);
        expect((await t.post("/data/get", { path: "products/p2/product_locales", entityId: "es" })).json.entity).toBeNull();

        // Unambiguous segments win over the flattened path.
        const viaSegments = await t.post("/data/query", { path: "ignored", pathSegments: ["products", "p1", "product_locales"] });
        expect(viaSegments.json.entities.map((e: any) => e.id)).toEqual(["es"]);
    });

    it("explains a subcollection with no foreign key", async () => {
        const res = await t.post("/data/query", { path: "products/p1/categories" });
        expect(res.status).toBe(400);
        expect(res.json.error.message).toContain("parentColumns");
    });

    it("deletes and broadcasts", async () => {
        expect((await t.post("/data/delete", { path: "products", entityId: "p3" })).status).toBe(200);
        expect((await t.post("/data/get", { path: "products", entityId: "p3" })).json.entity).toBeNull();
        expect(t.realtime.messages).toEqual([{ type: "change", table: "products", id: "p3", op: "delete" }]);
    });

    it("refuses writes to read-only tables", async () => {
        const ro = setup({ tables: { products: { readOnly: true } } });
        expect((await ro.post("/data/save", { path: "products", entityId: "x", status: "new", values: { name: "x" } })).status).toBe(403);
    });

    it("works with tables that only have a rowid", async () => {
        const saved = await t.post("/data/save", { path: "notes", entityId: "uuid-from-client", status: "new", values: { body: "hello" } });
        expect(saved.json.entity.id).toBe("1");
        const updated = await t.post("/data/save", { path: "notes", entityId: "1", status: "existing", values: { body: "edited" } });
        expect(updated.json.entity.values.body).toBe("edited");
    });

    it("refuses unknown columns and tables in filters and paths", async () => {
        expect((await t.post("/data/query", { path: "products", filter: { "nope": ["==", 1] } })).status).toBe(400);
        expect((await t.post("/data/query", { path: "products", orderBy: "price; DROP TABLE products" })).status).toBe(400);
        expect((await t.post("/data/query", { path: "nope" })).status).toBe(404);
        expect((await t.post("/data/query", { path: "products/p1" })).status).toBe(400);
        expect((await t.post("/data/query", { path: "products", filter: { price: ["LIKE", 1] } })).status).toBe(400);
    });

    it("stays under D1's 100 bound parameters", async () => {
        const many = Array.from({ length: 120 }, (_, i) => `p${i}`);
        const res = await t.post("/data/query", { path: "products", filter: { id: ["in", many] } });
        expect(res.status).toBe(400);
        expect(res.json.error.code).toBe("too_many_parameters");
    });
});

describe("realtime route", () => {
    it("refuses cross-site WebSocket upgrades", async () => {
        const { call } = setup();
        const res = await call("GET", "/realtime?table=products", undefined, { Upgrade: "websocket", Origin: "https://evil.example" });
        expect(res.status).toBe(403);
    });

    it("connects same-origin upgrades to the table's Durable Object", async () => {
        const { call, realtime } = setup();
        await call("GET", "/realtime?table=products", undefined, { Upgrade: "websocket", Origin: ORIGIN });
        expect(realtime.requests).toEqual(["table:products https://firecms-realtime.internal/connect"]);
    });

    it("does not open channels for hidden tables", async () => {
        const { call } = setup();
        const res = await call("GET", "/realtime?table=secrets", undefined, { Upgrade: "websocket", Origin: ORIGIN });
        expect(res.status).toBe(404);
    });
});

describe("storage", () => {
    it("uploads, describes, lists, serves and deletes files", async () => {
        const { call, bucket } = setup();

        const upload = await call("PUT", "/storage/object?key=" + encodeURIComponent("images/products/a.png"), "PNGDATA", {
            "content-type": "image/png",
            "x-firecms-metadata": encodeURIComponent(JSON.stringify({ uploadedBy: "editor" }))
        });
        expect(upload.status).toBe(200);
        expect(upload.json).toEqual({ path: "images/products/a.png", bucket: "media", storageUrl: "r2://media/images/products/a.png" });
        expect(bucket.objects.get("images/products/a.png")!.object.customMetadata).toEqual({ uploadedBy: "editor" });

        await call("PUT", "/storage/object?key=images/readme.txt", "hi", { "content-type": "text/plain" });

        const meta = await call("GET", "/storage/metadata?key=images/products/a.png");
        expect(meta.json).toMatchObject({ name: "a.png", size: 7, contentType: "image/png", bucket: "media" });

        const list = await call("GET", "/storage/list?prefix=images");
        expect(list.json.items.map((i: any) => i.fullPath)).toEqual(["images/readme.txt"]);
        expect(list.json.prefixes.map((i: any) => i.fullPath)).toEqual(["images/products"]);

        const file = await call("GET", "/storage/object?key=images/products/a.png");
        expect(file.json).toBe("PNGDATA");
        expect(file.headers.get("content-type")).toBe("image/png");
        expect(file.headers.get("content-security-policy")).toContain("sandbox");
        expect(file.headers.get("x-content-type-options")).toBe("nosniff");

        expect((await call("DELETE", "/storage/object?key=images/products/a.png")).status).toBe(200);
        expect((await call("GET", "/storage/metadata?key=images/products/a.png")).status).toBe(404);
    });

    it("rejects path tricks in keys", async () => {
        const { call } = setup();
        for (const key of ["../x", "/abs", "a/../b", "a\\b", ""]) {
            expect((await call("PUT", "/storage/object?key=" + encodeURIComponent(key), "x")).status).toBe(400);
        }
    });

    it("answers 404 when no bucket is configured", async () => {
        const { call } = setup({ bucket: undefined });
        expect((await call("GET", "/storage/list")).status).toBe(404);
    });
});
