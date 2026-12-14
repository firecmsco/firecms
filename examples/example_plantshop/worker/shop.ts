/**
 * The public shop API: GET /api/shop/plants and GET /api/shop/image?key=...
 *
 * Read-only and needs no sign-in. It only exposes published plants and images under
 * images/plants/; everything else stays behind FireCMS and Cloudflare Access.
 * Served by the public storefront Worker (worker/storefront.ts), and by the admin
 * Worker for the /shop/ preview.
 */
export interface ShopEnv {
    DB: D1Database;
    BUCKET: R2Bucket;
}

export async function handleShop(request: Request, env: ShopEnv): Promise<Response> {
    const url = new URL(request.url);
    if (request.method !== "GET") return new Response("Method not allowed", { status: 405 });

    if (url.pathname === "/api/shop/plants") {
        const { results } = await env.DB.prepare(`
            SELECT p.id, p.name, p.latin_name, p.description, p.price, p.currency, p.light,
                   p.watering, p.difficulty, p.pet_friendly, p.height_cm, p.main_image,
                   c.name AS category,
                   COALESCE((SELECT SUM(v.stock) FROM plant_variants v WHERE v.plant_id = p.id), 0) AS stock,
                   (SELECT MIN(v.price) FROM plant_variants v WHERE v.plant_id = p.id) AS from_price
            FROM plants p
            LEFT JOIN categories c ON c.id = p.category_id
            WHERE p.published = 1
            ORDER BY p.name
        `).all();
        return Response.json({ plants: results }, { headers: { "cache-control": "public, max-age=30" } });
    }

    if (url.pathname === "/api/shop/image") {
        const key = url.searchParams.get("key") ?? "";
        // Only plant images, and only plain keys under that folder.
        if (!/^images\/plants\/[A-Za-z0-9._-]+$/.test(key)) return new Response("Not found", { status: 404 });
        const object = await env.BUCKET.get(key);
        if (!object) return new Response("Not found", { status: 404 });
        return new Response(object.body, {
            headers: {
                "content-type": object.httpMetadata?.contentType ?? "application/octet-stream",
                "cache-control": "public, max-age=3600",
                "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
                "x-content-type-options": "nosniff"
            }
        });
    }

    return new Response("Not found", { status: 404 });
}
