import { cloudflareAccess, createFireCMSWorker, FireCMSAction, FireCMSRealtime } from "@firecms/cloudflare/worker";
import seedSql from "../seed/seed.sql?raw";
import { handleShop } from "./shop";
import { resetDemoData } from "./reset";

// Durable Object classes must be exported from the Worker's entry module.
export { FireCMSRealtime };

interface Env {
    DB: D1Database;
    BUCKET: R2Bucket;
    FIRECMS_REALTIME: DurableObjectNamespace;
    /** Comma-separated emails with full rights. Everyone else Access lets in is a demo user. */
    ADMIN_EMAILS?: string;
}

/** What demo users may do: browse, and create or edit entries. No deletes, no files. */
const DEMO_ACTIONS = new Set<FireCMSAction>(["read", "write", "files:read"]);

/** Plenty for any form in this admin; stops anyone filling D1 with huge rows. */
const MAX_SAVE_BYTES = 64 * 1024;

function adminEmails(env: Env): Set<string> {
    return new Set((env.ADMIN_EMAILS ?? "").split(",").map(e => e.trim().toLowerCase()).filter(Boolean));
}

/**
 * The admin API, at /api/firecms. Signed in through Cloudflare Access (locally:
 * FIRECMS_DEV_USER from .dev.vars). ADMIN_EMAILS get "admin"; anyone else "demo".
 */
const firecms = createFireCMSWorker((env: Env) => {
    const admins = adminEmails(env);
    return {
        db: env.DB,
        bucket: env.BUCKET,
        bucketName: "firecms-plantshop-files",
        realtime: env.FIRECMS_REALTIME,
        auth: cloudflareAccess({
            roles: ({ email }) => email && admins.has(email.toLowerCase()) ? ["admin"] : ["demo"]
        }),
        authorize: ({ user, action }) => user.roles.includes("admin") || DEMO_ACTIONS.has(action),
        tables: {
            plant_variants: { searchColumns: ["pot_size", "sku"] }
        }
    };
});

async function capSaveSize(request: Request): Promise<Request | Response> {
    const body = await request.arrayBuffer();
    if (body.byteLength > MAX_SAVE_BYTES) {
        return Response.json({ error: { message: "That entry is too large for this demo.", code: "too_large" } }, { status: 413 });
    }
    return new Request(request, { body });
}

export default {
    async fetch(request, env, ctx) {
        // Only /api/* reaches the Worker (assets.run_worker_first); the CMS and the
        // /shop/ preview page are static assets.
        const { pathname } = new URL(request.url);
        if (pathname.startsWith("/api/shop/")) return handleShop(request, env);
        if (request.method === "POST" && pathname.startsWith("/api/firecms/data/")) {
            const capped = await capSaveSize(request);
            if (capped instanceof Response) return capped;
            return firecms.fetch(capped, env, ctx);
        }
        return firecms.fetch(request, env, ctx);
    },

    // Nightly: put the demo data back (cron in wrangler.jsonc).
    async scheduled(_controller, env, ctx) {
        ctx.waitUntil(resetDemoData(env.DB, seedSql));
    }
} satisfies ExportedHandler<Env>;
