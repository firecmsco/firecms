import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { EntityReference, GeoPoint } from "@firecms/core";
import { createFireCMSWorker } from "../src/worker";
import { invalidateSchema } from "../src/worker/schema";
import { createD1DataSourceDelegate } from "../src/client/useD1DataSourceDelegate";
import { createR2StorageSource } from "../src/client/useR2StorageSource";
import { buildCollectionsFromD1Schema } from "../src/client/collectionsFromSchema";
import { decodeValue, encodeValues, reviveValues } from "../src/client/values";
import { createTestD1, createTestR2 } from "./shims";
import { TEST_SCHEMA } from "./fixtures";

const productProperties = {
    name: { dataType: "string" },
    price: { dataType: "number" },
    published: { dataType: "boolean" },
    tags: { dataType: "array", of: { dataType: "string" } },
    metadata: {
        dataType: "map",
        properties: {
            colour: { dataType: "string" },
            launched: { dataType: "date" }
        }
    },
    category_id: { dataType: "reference", path: "categories" },
    created_at: { dataType: "date" },
    released_at: { dataType: "date" }
};

describe("values", () => {
    it("round-trips CMS values through the wire format", () => {
        const values = {
            when: new Date("2026-03-04T05:06:07.000Z"),
            ref: new EntityReference("7", "categories"),
            where: new GeoPoint(41.4, 2.17),
            nested: { list: [new Date("2026-01-01T00:00:00.000Z"), "x"] },
            cleared: undefined
        };
        const wire = JSON.parse(JSON.stringify(encodeValues(values)));
        expect(wire.cleared).toBeNull();
        const back = decodeValue(wire) as any;
        expect(back.when).toEqual(values.when);
        expect(back.ref).toBeInstanceOf(EntityReference);
        expect(back.ref.id).toBe("7");
        expect(back.where).toEqual(values.where);
        expect(back.nested.list[0]).toEqual(values.nested.list[0]);
    });

    it("revives raw SQLite values from the collection's properties", () => {
        const revived = reviveValues({
            published: 1,
            tags: "[\"a\",\"b\"]",
            metadata: "{\"colour\":\"red\",\"launched\":\"2026-01-02T00:00:00.000Z\"}",
            category_id: 3,
            created_at: "2026-01-02T03:04:05.000Z",
            released_at: 1767312000,
            unknown_column: "kept as is"
        }, productProperties);

        expect(revived.published).toBe(true);
        expect(revived.tags).toEqual(["a", "b"]);
        expect(revived.metadata.launched).toEqual(new Date("2026-01-02T00:00:00.000Z"));
        expect(revived.category_id).toEqual(new EntityReference("3", "categories"));
        expect(revived.created_at).toEqual(new Date("2026-01-02T03:04:05.000Z"));
        // seconds and milliseconds both read as the same instant
        expect(revived.released_at).toEqual(new Date(1767312000 * 1000));
        expect(reviveValues({ d: 1767312000000 }, { d: { dataType: "date" } }).d).toEqual(new Date(1767312000000));
        expect(revived.unknown_column).toBe("kept as is");
    });

    it("leaves values alone when the property is a builder function", () => {
        expect(reviveValues({ x: "1" }, { x: () => ({ dataType: "number" }) }).x).toBe("1");
    });
});

describe("browser delegate against the Worker", () => {
    let fetchSpy: ReturnType<typeof jest.spyOn>;
    let bucket: ReturnType<typeof createTestR2>;

    beforeEach(() => {
        invalidateSchema("/api/firecms");
        const db = createTestD1();
        db.raw.exec(TEST_SCHEMA);
        bucket = createTestR2();
        const worker = createFireCMSWorker(() => ({
            db,
            bucket,
            bucketName: "media",
            auth: async () => ({ uid: "u", email: "e@example.com", displayName: null, roles: ["admin"] }),
            tables: { products: { dates: { released_at: "unix_seconds" } } }
        }));
        fetchSpy = jest.spyOn(globalThis, "fetch").mockImplementation(async (input: any, init?: any) =>
            worker.fetch(new Request(new URL(String(input), "http://localhost:5173"), init)));
    });

    afterEach(() => fetchSpy.mockRestore());

    it("saves and reads back typed values", async () => {
        const delegate = createD1DataSourceDelegate({ realtime: false });
        const collection = { properties: productProperties } as any;

        const category = await delegate.saveEntity({
            path: "categories",
            entityId: delegate.generateEntityId("categories"),
            values: delegate.cmsToDelegateModel({ name: "Shoes" }),
            status: "new"
        });
        expect(category.id).toBe("1");

        await delegate.saveEntity({
            path: "products",
            entityId: "p1",
            status: "new",
            values: delegate.cmsToDelegateModel({
                name: "Red shoe",
                price: 10,
                published: true,
                tags: ["red"],
                metadata: { colour: "red", launched: new Date("2026-01-02T00:00:00.000Z") },
                category_id: new EntityReference(category.id, "categories"),
                created_at: new Date("2026-05-06T07:08:09.000Z"),
                released_at: new Date("2026-01-02T00:00:00.000Z")
            })
        });

        const entity = await delegate.fetchEntity({ path: "products", entityId: "p1", collection });
        expect(entity!.values).toMatchObject({
            name: "Red shoe",
            price: 10,
            published: true,
            tags: ["red"],
            metadata: { colour: "red", launched: new Date("2026-01-02T00:00:00.000Z") },
            category_id: new EntityReference("1", "categories"),
            created_at: new Date("2026-05-06T07:08:09.000Z"),
            released_at: new Date("2026-01-02T00:00:00.000Z")
        });

        const byRef = await delegate.fetchCollection({
            path: "products",
            collection,
            filter: { category_id: ["==", new EntityReference("1", "categories")] }
        });
        expect(byRef.map(e => e.id)).toEqual(["p1"]);

        const byDate = await delegate.countEntities!({
            path: "products",
            filter: { created_at: [">", new Date("2026-01-01T00:00:00.000Z")] }
        });
        expect(byDate).toBe(1);

        expect(await delegate.checkUniqueField("products", "name", "Red shoe")).toBe(false);
        expect(await delegate.checkUniqueField("products", "name", "Red shoe", "p1")).toBe(true);

        await delegate.deleteEntity({ entity: entity! });
        expect(await delegate.fetchEntity({ path: "products", entityId: "p1" })).toBeUndefined();
    });

    it("listens to a collection and refreshes after its own writes", async () => {
        jest.useFakeTimers({ doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
        try {
            const delegate = createD1DataSourceDelegate({ realtime: false });
            const updates: string[][] = [];
            const unsubscribe = delegate.listenCollection!({
                path: "categories",
                onUpdate: (entities) => updates.push(entities.map(e => e.values.name))
            });
            await jest.advanceTimersByTimeAsync(10);
            await delegate.saveEntity({ path: "categories", values: { name: "Hats" }, status: "new" });
            await jest.advanceTimersByTimeAsync(500);
            unsubscribe();
            expect(updates).toEqual([[], ["Hats"]]);
        } finally {
            jest.useRealTimers();
        }
    });

    it("reads files and their metadata from R2", async () => {
        await bucket.put("docs/a.txt", "hello", { httpMetadata: { contentType: "text/plain" } });
        const storage = createR2StorageSource();

        const download = await storage.getDownloadURL("r2://media/docs/a.txt");
        expect(download.url).toBe("/api/firecms/storage/object?key=docs%2Fa.txt");
        expect(download.metadata).toMatchObject({ name: "a.txt", contentType: "text/plain", size: 5 });

        expect(await storage.getDownloadURL("docs/missing.txt")).toEqual({ url: null, fileNotFound: true });
        expect(await storage.getDownloadURL("https://cdn.example.com/x.png")).toEqual({ url: "https://cdn.example.com/x.png" });

        const file = await storage.getFile("docs/a.txt");
        expect(file?.name).toBe("a.txt");
        expect(await file?.text()).toBe("hello");

        const listing = await storage.list("docs");
        expect(listing.items.map(i => i.fullPath)).toEqual(["docs/a.txt"]);
        expect(listing.items[0].toString()).toBe("r2://media/docs/a.txt");
        expect(listing.items[0].parent?.fullPath).toBe("docs");

        await storage.deleteFile("docs/a.txt");
        expect(await storage.getFile("docs/a.txt")).toBeNull();
    });
});

describe("collections from the D1 schema", () => {
    it("builds properties, references and subcollections", async () => {
        invalidateSchema("/api/firecms");
        const db = createTestD1();
        db.raw.exec(TEST_SCHEMA);
        const worker = createFireCMSWorker(() => ({ db, auth: async () => ({ uid: "u", email: null, displayName: null, roles: [] }) }));
        const schema = await (await worker.fetch(new Request("http://localhost/api/firecms/schema"))).json() as any;

        const collections = buildCollectionsFromD1Schema(schema, {
            transform: (c) => c.id === "notes" ? undefined : c
        });
        const products = collections.find(c => c.id === "products")!;

        expect(collections.map(c => c.id).sort()).toEqual(["categories", "product_locales", "products", "secrets"]);
        expect(products.properties).toMatchObject({
            name: { dataType: "string", validation: { required: true } },
            price: { dataType: "number" },
            category_id: { dataType: "reference", path: "categories" }
        });
        expect(products.properties).not.toHaveProperty("id");
        expect(products.subcollections?.map(s => s.id)).toEqual(["product_locales"]);
        // The parent key is implied by the subcollection path, so it is not a field.
        expect(products.subcollections![0].properties).not.toHaveProperty("product_id");
    });
});
