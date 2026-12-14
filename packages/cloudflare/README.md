# @firecms/cloudflare

Run FireCMS on Cloudflare:

- **D1** for data. Each collection is a SQL table, each property a column. Works on tables you already have.
- **R2** for file and image fields.
- **Durable Objects** for live updates.
- **Cloudflare Access** for sign-in.

Two halves, one package:

| Import | Runs in | What it is |
|---|---|---|
| `@firecms/cloudflare/worker` | your Worker | JSON API over D1 and R2, Access check, realtime Durable Object |
| `@firecms/cloudflare` | the browser | FireCMS data source, storage source and auth controller that call that API |

The browser never talks to D1 directly. D1 is only reachable through a Worker binding.

A working app is in [`examples/example_cloudflare`](../../examples/example_cloudflare). Run it locally with no Cloudflare account:

```bash
pnpm install
cd examples/example_cloudflare
pnpm db:setup   # local D1: tables and demo data
pnpm dev     # CMS and API on http://localhost:5184
```

## Worker

```ts
import { cloudflareAccess, createFireCMSWorker, FireCMSRealtime } from "@firecms/cloudflare/worker";

export { FireCMSRealtime };

const firecms = createFireCMSWorker((env: Env) => ({
    db: env.DB,
    bucket: env.BUCKET,                 // optional: file fields
    realtime: env.FIRECMS_REALTIME,     // optional: live updates
    auth: cloudflareAccess()
}));

export default { fetch: (request, env, ctx) => firecms.fetch(request, env, ctx) };
```

Serve the CMS and the API from the same Worker:

```jsonc
// wrangler.jsonc
"assets": { "not_found_handling": "single-page-application", "run_worker_first": ["/api/*"] },
"durable_objects": { "bindings": [{ "name": "FIRECMS_REALTIME", "class_name": "FireCMSRealtime" }] },
"migrations": [{ "tag": "v1", "new_sqlite_classes": ["FireCMSRealtime"] }]
```

Options:

| Option | Default | |
|---|---|---|
| `db` | required | D1 binding |
| `auth` | required | `cloudflareAccess()` or your own `(request, env) => user \| null` |
| `authorize` | allow all | `({ user, action, table, key }) => boolean`, after sign-in |
| `bucket`, `bucketName` | none | R2 binding; name used in `r2://<bucketName>/<key>` URLs |
| `realtime` | none | `FireCMSRealtime` namespace; without it clients poll |
| `exposeTables` | `"all"` | or a list of table names |
| `tables` | `{}` | per table: `hidden`, `readOnly`, `parentColumns`, `dates`, `searchColumns` |
| `basePath` | `/api/firecms` | |
| `migrationsTable` | `d1_migrations` | hidden from the API |

## Browser

```tsx
import {
    CloudflareAccessDeniedView,
    useCloudflareAccessAuthController,
    useD1DataSourceDelegate,
    useR2StorageSource
} from "@firecms/cloudflare";

const authController = useCloudflareAccessAuthController();
const dataSourceDelegate = useD1DataSourceDelegate();
const storageSource = useR2StorageSource();
```

Pass them to `<FireCMS>` as usual. When `authController.user` is `null` after loading, render `<CloudflareAccessDeniedView authController={authController}/>`.

To generate collections from your tables instead of writing them: `const { collections } = useD1Collections()`, or `buildCollectionsFromD1Schema(schema)`.

## How tables map to collections

| FireCMS | Column |
|---|---|
| entity id | the primary key, or `rowid` if there is none |
| `string`, `number` | `TEXT`, `REAL` / `INTEGER` |
| `boolean` | `INTEGER` 0/1 |
| `date` | `TEXT` ISO 8601, or numbers: set `tables.<t>.dates.<column>` to `unix_ms` or `unix_seconds` |
| `map`, `array`, `geopoint` | `TEXT` holding JSON |
| `reference` | the target's id; `property.path` names the target table |
| file (`storage`) | `TEXT` holding the R2 key |

- **Collection `path`** is the table name.
- **Subcollections** are child tables. `products/42/product_locales` reads `product_locales` rows whose foreign key to `products` is 42. With several foreign keys to the parent, set `tables.product_locales.parentColumns.products`.
- **New entities** in tables with an `INTEGER PRIMARY KEY` get their id from SQLite.
- **Properties without a column** are rejected on save with a 400, not silently dropped.
- **Composite primary keys** are not supported. Those tables are listed as skipped in `/schema`.

## Text search

With a `<table>_fts` FTS5 table, search is a prefix match on every word. Without one, it is a `LIKE` over the table's text columns. Generate the index, its triggers and a rebuild:

```ts
import { ftsMigration } from "@firecms/cloudflare/worker";
ftsMigration("products", ["name", "description"]); // paste into a migration
```

D1 cannot export a database that has virtual tables. Adding FTS5 means `wrangler d1 export` needs the index dropped first.

## Auth with Cloudflare Access

Deployed, put an Access application in front of the Worker's hostname and set two variables:

```
CF_ACCESS_TEAM_DOMAIN = <team>.cloudflareaccess.com
CF_ACCESS_AUD = <application AUD tag>
```

The Worker verifies the `Cf-Access-Jwt-Assertion` JWT (RS256, issuer, audience, expiry) against your team's keys. Without the two variables a deployed Worker answers 500: it fails closed. Map users to FireCMS roles with `cloudflareAccess({ roles: ({ email }) => [...] })`. The default is `["admin"]` for everyone Access lets in.

Locally there is no Access. `FIRECMS_DEV_USER=<email>` in `.dev.vars` signs you in as that email. It is honoured only for requests to `localhost`, so it cannot open a deployed Worker.

Use a hostname-based Access application on a custom domain. Worker-level Access (the one-click option for `*.workers.dev`) rejects WebSocket upgrades, so realtime falls back to polling there.

## Realtime

After each write through the Worker, the table's `FireCMSRealtime` Durable Object tells connected editors which row changed, and their open views refetch. D1 has no change feed: writes made outside the Worker (other apps, `wrangler d1 execute`) show up only on the next fetch or poll. Without a WebSocket, clients poll every 15 s (`useD1DataSourceDelegate({ realtime: { pollingInterval } })`).

## Security notes

- Values are always bound parameters. Table and column names from requests are checked against the live schema and quoted, never interpolated raw.
- State-changing requests need the `x-firecms-client` header, and are refused when `Origin` is another site. WebSocket upgrades must be same-origin.
- Files are served with `Content-Security-Policy: sandbox` and `nosniff`, so an uploaded HTML or SVG file cannot run script on the CMS origin.
- Error logs carry messages only, never row values.

## Limits

D1 allows 100 bound parameters per statement. An `in` filter with more values is refused with a clear error. Uploads go through the Worker, so they are capped at the request body limit: 100 MB on Free and Pro.
