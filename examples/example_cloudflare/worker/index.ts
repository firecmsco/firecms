import { cloudflareAccess, createFireCMSWorker, FireCMSRealtime } from "@firecms/cloudflare/worker";

// Durable Object classes must be exported from the Worker's entry module.
export { FireCMSRealtime };

interface Env {
    DB: D1Database;
    BUCKET: R2Bucket;
    FIRECMS_REALTIME: DurableObjectNamespace;
}

const firecms = createFireCMSWorker((env: Env) => ({
    db: env.DB,
    bucket: env.BUCKET,
    bucketName: "firecms-example-files",
    realtime: env.FIRECMS_REALTIME,
    // Locally: FIRECMS_DEV_USER from .dev.vars. Deployed: the Cloudflare Access JWT.
    auth: cloudflareAccess()
}));

export default {
    async fetch(request, env, ctx) {
        // Only /api/* reaches the Worker (assets.run_worker_first); the CMS itself is
        // served as static assets.
        return firecms.fetch(request, env, ctx);
    }
} satisfies ExportedHandler<Env>;
