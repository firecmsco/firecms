# FireCMS on Cloudflare: example

A product catalogue on plain D1 tables, with images in R2, live updates through a Durable Object, and Cloudflare Access for sign-in. Uses [`@firecms/cloudflare`](../../packages/cloudflare).

## Run it locally

No Cloudflare account needed. D1, R2 and the Durable Object run on your machine, under `.wrangler/state`.

```bash
pnpm install          # from the repo root
cd examples/example_cloudflare
pnpm db:setup         # create the tables and load demo data
pnpm dev              # http://localhost:5184
```

Or `pnpm cloudflare` from the repo root once `pnpm db:setup` has run.

`pnpm dev` copies `.dev.vars.example` to `.dev.vars`, which signs you in as `dev@example.com`. `pnpm db:reset` wipes the local data and loads it again.

## What is where

| Path | |
|---|---|
| `migrations/` | The tables. Plain SQL, nothing FireCMS-specific, plus the FTS5 search index |
| `seed.sql` | Demo data |
| `worker/index.ts` | The Worker: the FireCMS API under `/api/firecms` |
| `src/collections.ts` | Collections. Property keys are column names |
| `src/App.tsx` | FireCMS wired to the Worker |
| `wrangler.jsonc` | Bindings: D1, R2, Durable Object, static assets |

## Deploy

1. `wrangler d1 create firecms-example`, and put the id it prints in `wrangler.jsonc`.
2. `wrangler r2 bucket create firecms-example-files`
3. `wrangler d1 migrations apply firecms-example --remote`
4. Put a Cloudflare Access application in front of the Worker's hostname. Use a custom domain if you want realtime; Worker-level Access on `*.workers.dev` blocks WebSockets.
5. Set `CF_ACCESS_TEAM_DOMAIN` and `CF_ACCESS_AUD` as Worker variables.
6. `pnpm deploy:worker`

Until step 5 is done, the deployed API answers 500 to every request.
