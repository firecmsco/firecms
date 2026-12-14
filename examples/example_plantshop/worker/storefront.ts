import { handleShop, ShopEnv } from "./shop";

/**
 * The public storefront Worker (wrangler.storefront.jsonc). A separate Worker so it
 * can stay open while Cloudflare Access protects the admin Worker. It serves the
 * shop page as static assets and only the read-only /api/shop routes; it has no
 * FireCMS API and no way to write.
 */
export default {
    async fetch(request, env) {
        const { pathname } = new URL(request.url);
        if (pathname.startsWith("/api/shop/")) return handleShop(request, env);
        return new Response("Not found", { status: 404 });
    }
} satisfies ExportedHandler<ShopEnv>;
