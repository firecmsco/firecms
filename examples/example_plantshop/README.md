# Plant shop demo: FireCMS on Cloudflare

A small plant shop built on [`@firecms/cloudflare`](../../packages/cloudflare):

- **Admin**: FireCMS for plants, pot-size variants, categories and orders. Anyone can sign in with their email to try it. Demo data is restored every night.
- **Storefront**: a public page that lists the published plants.

Both read the same D1 tables. Images live in R2. Two Workers:

| Worker | Config | Who can reach it |
|---|---|---|
| `firecms-plantshop` | `wrangler.jsonc` | Behind Cloudflare Access: the admin, plus a `/shop/` preview |
| `firecms-plantshop-store` | `wrangler.storefront.jsonc` | Public: the shop page and the read-only `/api/shop` routes only |

| Cloudflare piece | Used for |
|---|---|
| D1 | Plain SQL tables: `categories`, `plants`, `plant_variants`, `orders`, `order_items` |
| R2 | Plant photos |
| Durable Object | Live updates between open admin tabs |
| Access | Sign-in for the admin (not the storefront) |
| Cron trigger | Nightly reset of the demo data |

Orders hold no customer details on purpose: the demo shows the data flow, not how to store personal data.

## Run it locally

No Cloudflare account needed. D1, R2 and the Durable Object run on your machine, under `.wrangler/state`.

```bash
# from the repo root
pnpm install
cd examples/example_plantshop
pnpm db:setup   # tables, demo data (20 plants, 48 orders) and plant images
pnpm dev        # http://localhost:5185
```

Then:

1. Open http://localhost:5185. You are signed in as `dev@example.com`, from `.dev.vars`, which `pnpm dev` creates.
2. Open **View shop** (top right) in another tab.
3. In the admin, switch on **Published** for Lavender and reload the shop. It appears, marked sold out: its only pot size has no stock.
4. Open Lavender and go to its **Variants** tab. Set the stock to 12 and reload the shop.
5. Search plants for `ficus`. The search uses the FTS5 index from `migrations/0003_plants_search.sql`.
6. Upload a photo to a plant. It goes to the local R2 bucket and shows in both the admin and the shop.

`pnpm db:reset` wipes the local data and loads it again.

To see the admin as a demo visitor, set `FIRECMS_DEV_USER` in `.dev.vars` to an email that is not in `ADMIN_EMAILS` and restart. A "Demo · resets nightly" notice appears, and delete and image upload are off. To run the nightly reset by hand while `pnpm dev` runs:

```bash
curl "http://localhost:5185/cdn-cgi/handler/scheduled?cron=0+3+*+*+*"
```

`pnpm dev:storefront` runs the public storefront Worker alone on http://localhost:5186.

## Demo mode

| | Admins (`ADMIN_EMAILS`) | Everyone else Access lets in |
|---|---|---|
| Browse and search | ✅ | ✅ |
| Create and edit | ✅ | ✅, restored nightly |
| Delete entries | ✅ | ❌ |
| Upload or delete images | ✅ | ❌ |

The Worker enforces this (`authorize` in `worker/index.ts`); the admin UI only hides the buttons. Saves over 64 KB are refused, so nobody can fill the database with huge rows. At 03:00 UTC, `worker/reset.ts` puts `seed/seed.sql` back in one transaction.

Demo edits show up on the public storefront until the next reset. Text is rendered as text, never as HTML, but a visitor can still change what a plant is called. If that matters, keep demo users off `published` plants, or point the storefront at data they cannot edit.

## How it is built, step by step

Each step is one file or folder. To build your own shop, copy this folder and change the steps that matter to you.

### 1. Tables: `migrations/`

Plain SQL, nothing FireCMS-specific. One collection per table, one property per column.

- `0001_catalogue.sql`: categories, plants, and `plant_variants`. The variants table's foreign key to `plants` makes it a subcollection.
- `0002_orders.sql`: orders, and `order_items`, a subcollection that references plants.
- `0003_plants_search.sql`: the FTS5 index. Generate your own with `ftsMigration("plants", [...columns])` from `@firecms/cloudflare/worker`.

Booleans are `INTEGER` 0/1. Lists and objects (`tags`, `care`) are `TEXT` holding JSON. Dates are ISO text. Images are the R2 key.

### 2. Demo data: `seed/`

- `seed.sql`: categories, plants, variants and orders.
- `images/`: one SVG per plant.
- `scripts/upload-images.mjs`: puts the images into R2 under `images/plants/`, the key each plant row points to.

### 3. Worker: `worker/index.ts`

- `createFireCMSWorker(...)` serves the admin API at `/api/firecms`. It needs a signed-in user: `cloudflareAccess()`.
- `shop()` serves the public API at `/api/shop`. It is read-only and needs no sign-in. It only returns published plants, and only serves images under `images/plants/`.

`wrangler.jsonc` binds D1 (`DB`), R2 (`BUCKET`) and the Durable Object (`FIRECMS_REALTIME`). It sends `/api/*` to the Worker and everything else to static assets.

### 4. Admin: `src/`

- `collections/plants.ts`: plants with their Variants subcollection. Enums with colours for light, watering and difficulty; a map for care; a storage field for the photo.
- `collections/orders.ts`: orders, newest first, with their Items subcollection.
- `collections/categories.ts`
- `App.tsx`: FireCMS wired to the Worker with `useD1DataSourceDelegate`, `useR2StorageSource` and `useCloudflareAccessAuthController`.

Property keys are column names. A property with no matching column is refused on save, so the collections and tables cannot drift apart silently.

### 5. Storefront: `public/shop/index.html` and `worker/storefront.ts`

One HTML file, no build step. It fetches `/api/shop/plants` and renders cards. Text goes in with `textContent`, never `innerHTML`, because it comes from the CMS.

It is served by its own Worker (`wrangler.storefront.jsonc`) so it stays public while Access protects the admin. That Worker binds the same D1 database and R2 bucket, and its code only has the read-only shop routes in `worker/shop.ts`.

### 6. Demo mode: `worker/index.ts`, `worker/reset.ts`, `src/roles.ts`

Roles from `ADMIN_EMAILS`, the `authorize` rule, the 64 KB save limit and the nightly reset. See [Demo mode](#demo-mode).

## Deploy to Cloudflare

You need a Cloudflare account with R2 switched on (dashboard → R2), and a Zero Trust team (dashboard → Zero Trust, pick a team name). Everything else is free-tier friendly.

Run these from this folder.

1. Sign in to Cloudflare. Never paste an API token into a chat or a file.

   ```bash
   npx wrangler login
   ```

2. Create the database. Put the `database_id` it prints into both `wrangler.jsonc` and `wrangler.storefront.jsonc`. When Wrangler offers to add the binding for you, answer **n**: the configs already have it, as `DB`.

   ```bash
   npx wrangler d1 create firecms-plantshop
   ```

3. Create the bucket. Answer **n** to the same offer; the binding is `BUCKET`.

   ```bash
   npx wrangler r2 bucket create firecms-plantshop-files
   ```

4. Create the tables, then load the demo data and images.

   ```bash
   npx wrangler d1 migrations apply firecms-plantshop --remote
   ```

   ```bash
   npx wrangler d1 execute firecms-plantshop --remote --file=seed/seed.sql
   ```

   ```bash
   node scripts/upload-images.mjs --remote
   ```

5. Deploy both Workers. The first deploy may ask you to register a `workers.dev` subdomain.

   ```bash
   pnpm deploy:worker
   ```

   ```bash
   pnpm deploy:storefront
   ```

   The storefront is live at `https://firecms-plantshop-store.<subdomain>.workers.dev`. The admin refuses every request until steps 6 and 7 are done.

6. Put Access in front of the admin Worker only: Workers & Pages → **firecms-plantshop** → Settings → Domains & Routes → **Manage Worker access**.
   - Scope: **All traffic**.
   - Policy, for an open demo: create one in Zero Trust → Access → Policies with action **Allow** and include **Everyone**, then pick it here. Visitors sign in with their email and a one-time code. One-time PIN must be on under Zero Trust → Settings → Authentication.
   - Policy, for a private admin: pick **Cloudflare account** instead.
   - Leave **firecms-plantshop-store** without Access.

7. Give the admin Worker its settings. Each command asks for the value; they take effect without a redeploy.

   ```bash
   npx wrangler secret put CF_ACCESS_TEAM_DOMAIN
   ```

   ```bash
   npx wrangler secret put CF_ACCESS_AUD
   ```

   ```bash
   npx wrangler secret put ADMIN_EMAILS
   ```

   - `CF_ACCESS_TEAM_DOMAIN`: `<team>.cloudflareaccess.com`.
   - `CF_ACCESS_AUD`: the Access application's AUD tag (Zero Trust → Access → Applications). The login page's address also shows it, as `kid`.
   - `ADMIN_EMAILS`: comma-separated emails with full rights. Everyone else is a demo user.

8. Open the admin in a private window, sign in, and check that `/api/firecms/me` shows your email with the role `admin`.

To change the tables later, add a file to `migrations/` and rerun the `migrations apply` command, then update `seed/seed.sql` so the nightly reset matches.
