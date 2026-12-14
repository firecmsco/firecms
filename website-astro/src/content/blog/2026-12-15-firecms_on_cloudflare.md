---
slug: firecms_on_cloudflare
title: "FireCMS on Cloudflare: a Plant Shop on D1, R2 and Workers"
description: "We built a plant shop on Cloudflare: a FireCMS admin panel and a public storefront on one D1 database, with images in R2, live updates through Durable Objects and sign-in with Cloudflare Access. How it works, step by step."
seoTitle: "FireCMS on Cloudflare: Admin Panel & CMS for D1 and R2"
seoDescription: "Run FireCMS on Cloudflare: D1 tables as collections, R2 for files, Durable Objects for realtime and Access for sign-in. Step-by-step guide and live demo."
pubDate: 2026-12-15
image: /img/blog/cloudflare_plantshop_hero.jpg
authors: marian
---

![FireCMS admin panel and a public storefront, both running on Cloudflare Workers with D1 and R2](/img/blog/cloudflare_plantshop_hero.webp)

FireCMS started on Firebase, and Firebase is still where most people use it. But FireCMS never needed Firebase. It needs three things: somewhere to read and write data, somewhere to keep files, and a way to know who is signed in.

Cloudflare has all three. So we built `@firecms/cloudflare`, which turns FireCMS into an admin panel and CMS for [Cloudflare D1](https://developers.cloudflare.com/d1/), with files in [R2](https://developers.cloudflare.com/r2/) and everything served by [Cloudflare Workers](https://developers.cloudflare.com/workers/). To show it, we built a demo: **Leaf & Pot**, a small plant shop.

- **An admin panel** for plants, pot sizes, categories and orders, built with FireCMS.
- **A public storefront** that lists the plants for sale.
- **Both on one D1 database**, with images in R2. Nothing else to host.

Try it:

- **Storefront:** [firecms-plantshop-store.plantshop.workers.dev](https://firecms-plantshop-store.plantshop.workers.dev)
- **Admin:** [firecms-plantshop.plantshop.workers.dev](https://firecms-plantshop.plantshop.workers.dev). Sign in with any email and Cloudflare sends you a code. Edit whatever you like: the demo data is restored every night.

The code is in the FireCMS repository, in [`examples/example_plantshop`](https://github.com/firecmsco/firecms/tree/main/examples/example_plantshop). This post walks through how it works and how to build your own.

<!-- truncate -->

## One admin panel, any backend

FireCMS is a React app. Everything you see, from tables and forms to search, references and file fields, talks to the backend through three interfaces:

| Interface | Job |
|---|---|
| `DataSourceDelegate` | Fetch, save, delete, count and search entities. Optionally, listen to changes. |
| `StorageSource` | Upload files, give back a URL to show them, list and delete them. |
| `AuthController` | Say who is signed in, and sign them out. |

You pass one of each to the `<FireCMS>` component:

```tsx
<FireCMS
    dataSourceDelegate={dataSourceDelegate}
    storageSource={storageSource}
    authController={authController}
    navigationController={navigationController}
    userConfigPersistence={userConfigPersistence}>
    ...
</FireCMS>
```

![Diagram: FireCMS connects to Firebase, Cloudflare or any backend through DataSourceDelegate, StorageSource and AuthController](/img/blog/firecms_any_backend_dark.svg)

The Firebase package, `@firecms/firebase`, is one implementation of those three interfaces: Firestore, Cloud Storage and Firebase Auth. The rest of FireCMS doesn't know or care. That's why the same collections, forms and plugins work on any backend you connect. The [custom backend guide](/docs/self/controllers) shows how to write your own, the [custom storage guide](/docs/self/custom_storage) covers files, and the [graph example](https://github.com/firecmsco/firecms/tree/main/examples/example_graph) runs FireCMS on an in-memory datasource with no Firebase at all.

`@firecms/cloudflare` is another implementation. This time it covers the whole stack.

## Why Cloudflare is a good fit

**D1 is SQL.** [D1](https://developers.cloudflare.com/d1/) is SQLite, managed by Cloudflare. People pick D1 because they want real tables, so that's what FireCMS uses: each collection is a table and each property is a column. Your data stays usable by the rest of your app, your [migrations](https://developers.cloudflare.com/d1/reference/migrations/) and your SQL tools, with nothing FireCMS-specific in it.

**One Worker serves the app and its API.** The FireCMS app is static files, and [Workers serve static assets](https://developers.cloudflare.com/workers/static-assets/). The same Worker answers the API under `/api/firecms`. It's one deploy and one origin, so there's no CORS to configure.

**R2 holds the files.** Uploads go through the Worker into [R2](https://developers.cloudflare.com/r2/), and images come back through the Worker too. The bucket never needs to be public.

**Durable Objects give you realtime.** D1 has no change feed. So after every save, the Worker tells a [Durable Object](https://developers.cloudflare.com/durable-objects/), one per table, and the Durable Object tells every open admin tab to refresh. It holds those connections with the [WebSocket Hibernation API](https://developers.cloudflare.com/durable-objects/best-practices/websockets/), so idle editors cost nothing. Two editors see each other's changes within a second.

**Access does sign-in.** Put [Cloudflare Access](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) in front of the Worker and you don't build a login screen, a user table or password resets. Access signs people in; the Worker checks the token Access adds to each request.

**All of it runs on your laptop.** [Wrangler](https://developers.cloudflare.com/workers/wrangler/) runs D1, R2 and Durable Objects locally, under `.wrangler/state`. With the [Cloudflare Vite plugin](https://developers.cloudflare.com/workers/vite-plugin/), one `vite dev` serves the FireCMS app with hot reload and runs the Worker next to it. You don't need a Cloudflare account until you deploy.

## How the plant shop fits together

![Architecture diagram: an admin Worker behind Cloudflare Access and a public storefront Worker, sharing D1, R2 and a Durable Object](/img/blog/firecms_cloudflare_architecture_dark.svg)

The browser can't talk to D1 directly, because D1 is only reachable from a Worker. So the package has two halves:

- **`@firecms/cloudflare/worker`** runs in your Worker. It turns FireCMS requests into SQL against D1, serves files from R2, checks Cloudflare Access tokens and broadcasts changes through the `FireCMSRealtime` Durable Object.
- **`@firecms/cloudflare`** runs in the browser. It provides the three FireCMS interfaces, and they call that Worker.

The plant shop has two Workers:

- **The admin Worker** sits behind Access and serves FireCMS.
- **The storefront Worker** is public. It binds the same D1 database and R2 bucket, but its code can only read published plants and their images.

Keeping them apart means the public side has no admin code to attack.

![The plant shop admin panel in FireCMS, with plants, photos from R2 and categories from D1](/img/blog/cloudflare_plantshop_admin.webp)

### How tables become collections

| FireCMS | D1 column |
|---|---|
| Entity id | The primary key. Tables with `INTEGER PRIMARY KEY` get their ids from SQLite. |
| `string`, `number` | `TEXT`, `REAL` or `INTEGER` |
| `boolean` | `INTEGER`, 0 or 1 |
| `date` | ISO text, or Unix seconds or milliseconds |
| `map`, `array` | `TEXT` holding JSON |
| `reference` | The id of the referenced row |
| File field | `TEXT` holding the R2 key |
| Subcollection | A child table with a foreign key to its parent |

Subcollections deserve a word. In the plant shop, `plant_variants` has a foreign key to `plants`. Give a plant a subcollection whose `path` is `plant_variants`, and FireCMS shows each plant's pot sizes on its own tab. The Worker finds the foreign key and filters by it, so there's no extra configuration.

Text search uses SQLite's [FTS5](https://www.sqlite.org/fts5.html), which [D1 supports](https://developers.cloudflare.com/d1/sql-api/sql-statements/), when the table has a `<table>_fts` index, and a plain text match otherwise.

## Build your own, step by step

Copy `examples/example_plantshop` and change what you need. Here is what each part does.

### 1. Run the example

From a clone of the [FireCMS repository](https://github.com/firecmsco/firecms):

```bash
pnpm install
cd examples/example_plantshop
pnpm db:setup
pnpm dev
```

`pnpm db:setup` creates the tables in a local D1 database, loads 20 plants and 48 orders, and puts the plant images in a local R2 bucket. Open [localhost:5185](http://localhost:5185). Locally there is no Access, so `.dev.vars` signs you in as a test user. The Worker only accepts that shortcut for requests to `localhost`, so it can't open a deployed Worker.

### 2. Write your tables

Plain SQL [migrations](https://developers.cloudflare.com/d1/reference/migrations/), in `migrations/`:

```sql
CREATE TABLE plants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  latin_name TEXT,
  category_id INTEGER REFERENCES categories(id),
  price REAL NOT NULL DEFAULT 0,
  published INTEGER NOT NULL DEFAULT 0,
  tags TEXT,          -- JSON array
  main_image TEXT,    -- R2 key
  created_at TEXT,
  updated_at TEXT
);

CREATE TABLE plant_variants (
  id TEXT PRIMARY KEY,
  plant_id TEXT NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  pot_size TEXT NOT NULL,
  price REAL NOT NULL,
  stock INTEGER NOT NULL DEFAULT 0,
  sku TEXT UNIQUE
);
```

Already have D1 tables, maybe from Drizzle? Skip this step. FireCMS works on the tables you have.

### 3. Add the Worker

`worker/index.ts` mounts the FireCMS API:

```ts
import { cloudflareAccess, createFireCMSWorker, FireCMSRealtime } from "@firecms/cloudflare/worker";

export { FireCMSRealtime };

const firecms = createFireCMSWorker((env: Env) => ({
    db: env.DB,
    bucket: env.BUCKET,
    realtime: env.FIRECMS_REALTIME,
    auth: cloudflareAccess()
}));

export default {
    fetch: (request, env, ctx) => firecms.fetch(request, env, ctx)
} satisfies ExportedHandler<Env>;
```

`wrangler.jsonc` binds D1, R2 and the Durable Object. It also tells Cloudflare to [send `/api/*` to the Worker](https://developers.cloudflare.com/workers/static-assets/) and everything else to the FireCMS app:

```jsonc
"assets": {
  "not_found_handling": "single-page-application",
  "run_worker_first": ["/api/*"]
}
```

Values are always bound as SQL parameters. Table and column names are checked against the live schema before they go anywhere near a query.

### 4. Describe your collections

Property keys are column names:

```ts
const variantsCollection = buildCollection({
    id: "variants",
    path: "plant_variants", // child table, linked by its foreign key
    name: "Variants",
    properties: {
        pot_size: { name: "Pot size", dataType: "string" },
        price: { name: "Price", dataType: "number" },
        stock: { name: "Stock", dataType: "number" },
        sku: { name: "SKU", dataType: "string", validation: { unique: true } }
    }
});

export const plantsCollection = buildCollection({
    id: "plants",
    path: "plants",
    name: "Plants",
    textSearchEnabled: true,
    subcollections: [variantsCollection],
    properties: {
        main_image: { name: "Photo", dataType: "string", storage: { storagePath: "images/plants" } },
        name: { name: "Name", dataType: "string" },
        category_id: { name: "Category", dataType: "reference", path: "categories" },
        published: { name: "Published", dataType: "boolean" },
        tags: { name: "Tags", dataType: "array", of: { dataType: "string" } }
    }
});
```

If a property has no matching column, the save is refused with an error that names it. Your collections and tables can't drift apart without you noticing. To skip writing collections at all, `useD1Collections()` builds them from the database schema.

Then connect FireCMS to the Worker:

```tsx
const authController = useCloudflareAccessAuthController();
const dataSourceDelegate = useD1DataSourceDelegate();
const storageSource = useR2StorageSource();
```

### 5. Add your own routes

The storefront isn't FireCMS at all. It's one HTML file and a few lines of SQL in `worker/shop.ts`:

```ts
const { results } = await env.DB.prepare(`
    SELECT p.id, p.name, p.latin_name, p.price, p.main_image, c.name AS category,
           (SELECT SUM(v.stock) FROM plant_variants v WHERE v.plant_id = p.id) AS stock
    FROM plants p LEFT JOIN categories c ON c.id = p.category_id
    WHERE p.published = 1
`).all();
```

![The public Leaf & Pot storefront, reading published plants from D1 and images from R2](/img/blog/cloudflare_plantshop_shop.webp)

This is the point of using real tables: FireCMS edits the data, and the rest of your app reads it with plain SQL.

### 6. Deploy

Sign in to Cloudflare in your terminal. Never paste an API token into a chat or a file.

```bash
npx wrangler login
```

Create the database. Copy the `database_id` it prints into `wrangler.jsonc` and `wrangler.storefront.jsonc`.

```bash
npx wrangler d1 create firecms-plantshop
```

Create the bucket and the tables:

```bash
npx wrangler r2 bucket create firecms-plantshop-files
```

```bash
npx wrangler d1 migrations apply firecms-plantshop --remote
```

Deploy both Workers:

```bash
pnpm deploy:worker
```

```bash
pnpm deploy:storefront
```

The storefront works right away. The admin refuses every request until Access is set up: it fails closed.

### 7. Put Access in front of the admin

In the Cloudflare dashboard, open the admin Worker → **Settings** → **Domains & Routes** → **Manage Worker access** ([how it works](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)). Choose **All traffic** and an [Access policy](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/):

- **Cloudflare account**, so only you get in.
- **A policy that includes Everyone**, so anyone can sign in with an email code, like our demo.

Then give the Worker your team domain and the Access application's AUD tag as [secrets](https://developers.cloudflare.com/workers/configuration/secrets/):

```bash
npx wrangler secret put CF_ACCESS_TEAM_DOMAIN
```

```bash
npx wrangler secret put CF_ACCESS_AUD
```

Leave the storefront Worker without Access, so it stays public.

## Making it a public demo

We wanted anyone to try the admin without being able to wreck it. Three small pieces do that.

**Roles.** Emails listed in an `ADMIN_EMAILS` setting are admins. Everyone else Access lets in is a demo user, and the Worker decides what each may do:

```ts
const DEMO_ACTIONS = new Set(["read", "write", "files:read"]);

createFireCMSWorker((env: Env) => ({
    // ...
    auth: cloudflareAccess({
        roles: ({ email }) => admins.has(email) ? ["admin"] : ["demo"]
    }),
    authorize: ({ user, action }) => user.roles.includes("admin") || DEMO_ACTIONS.has(action)
}));
```

Demo users can create and edit, but they can't delete entries or upload images. The admin UI hides those buttons, and the Worker refuses the requests anyway.

**A size cap.** Saves over 64 KB are refused, so nobody can fill the database with huge rows.

**A nightly reset.** A [Cron Trigger](https://developers.cloudflare.com/workers/configuration/cron-triggers/) runs at 03:00 UTC and restores the demo data in a single D1 transaction. Visitors see either yesterday's data or the fresh copy, never an empty shop.

## Good to know

- **Realtime only sees writes made through the Worker.** D1 has no change feed. If another app writes to the same tables, open admin tabs pick that up on their next refresh.
- **Worker-level Access blocks WebSockets.** On a `*.workers.dev` hostname, the admin falls back to refreshing every 15 seconds. With your own domain and a hostname-based Access application, live updates work.
- **D1 allows 100 bound values per query** ([D1 limits](https://developers.cloudflare.com/d1/platform/limits/)). An `in` filter with more values is refused with a clear message.
- **D1 can't export a database that has FTS5 tables** ([import and export](https://developers.cloudflare.com/d1/best-practices/import-export-data/)). Drop the search index before `wrangler d1 export`, then recreate it.
- **Uploads go through the Worker,** so they are capped at the request size limit: 100 MB on the Free and Pro plans ([Workers limits](https://developers.cloudflare.com/workers/platform/limits/)).

## Where to go next

- [`examples/example_plantshop`](https://github.com/firecmsco/firecms/tree/main/examples/example_plantshop): the plant shop from this post, with a step-by-step README.
- [`examples/example_cloudflare`](https://github.com/firecmsco/firecms/tree/main/examples/example_cloudflare): a smaller example, if you want the minimum.
- [`packages/cloudflare`](https://github.com/firecmsco/firecms/tree/main/packages/cloudflare): the package, with every Worker option.
- [Building a custom backend](/docs/self/controllers): the three interfaces, for any other database or storage.

FireCMS was never meant to be a Firebase-only tool. Firebase was the first backend, and Cloudflare is the second one we ship. If you run FireCMS on something else, tell us about it on [GitHub](https://github.com/firecmsco/firecms) or [Discord](https://discord.gg/fxy7xsQm3m).
