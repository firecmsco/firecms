import { StorageItem, StorageListResponse, StorageMetadataResponse } from "../shared/wire.js";
import { R2BucketLike, R2ObjectLike } from "./cf_types.js";
import { HttpError, jsonResponse } from "./errors.js";

export interface StorageContext {
    bucket: R2BucketLike;
    bucketName: string;
}

const MAX_KEY_BYTES = 1024;
const MAX_METADATA_BYTES = 8192;

/**
 * Object keys come from the client. Reject anything that is not a plain relative path,
 * so a key can never look like a path traversal to whatever later mirrors the bucket.
 */
export function validateKey(key: string | null): string {
    if (!key) throw new HttpError(400, "invalid_key", "Missing file key");
    if (new TextEncoder().encode(key).length > MAX_KEY_BYTES) throw new HttpError(400, "invalid_key", "File key is too long");
    if (key.startsWith("/") || key.split("/").some(s => s === ".." || s === ".") || /[\u0000-\u001f\\]/.test(key)) {
        throw new HttpError(400, "invalid_key", `Invalid file key "${key}"`);
    }
    return key;
}

function lastSegment(key: string): string {
    const trimmed = key.endsWith("/") ? key.slice(0, -1) : key;
    return trimmed.substring(trimmed.lastIndexOf("/") + 1);
}

function toMetadata(ctx: StorageContext, object: R2ObjectLike): StorageMetadataResponse {
    return {
        bucket: ctx.bucketName,
        fullPath: object.key,
        name: lastSegment(object.key),
        size: object.size,
        contentType: object.httpMetadata?.contentType ?? "application/octet-stream",
        customMetadata: object.customMetadata ?? {}
    };
}

export async function uploadObject(ctx: StorageContext, request: Request, key: string): Promise<Response> {
    let customMetadata: Record<string, string> | undefined;
    const metadataHeader = request.headers.get("x-firecms-metadata");
    if (metadataHeader) {
        if (metadataHeader.length > MAX_METADATA_BYTES) throw new HttpError(400, "invalid_metadata", "File metadata is too large");
        try {
            const parsed = JSON.parse(decodeURIComponent(metadataHeader)) as Record<string, unknown>;
            customMetadata = Object.fromEntries(Object.entries(parsed).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)]));
        } catch {
            throw new HttpError(400, "invalid_metadata", "x-firecms-metadata must be URI-encoded JSON");
        }
    }
    const contentType = request.headers.get("content-type") ?? "application/octet-stream";
    await ctx.bucket.put(key, request.body, {
        httpMetadata: { contentType },
        customMetadata
    });
    return jsonResponse({ path: key, bucket: ctx.bucketName, storageUrl: `r2://${ctx.bucketName}/${key}` });
}

/**
 * Files are served from the CMS origin, so a stored HTML or SVG file opened directly
 * would run with the editor's session. The sandbox CSP and nosniff stop that; images,
 * video and downloads still work.
 */
const FILE_SECURITY_HEADERS = {
    "content-security-policy": "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox",
    "x-content-type-options": "nosniff",
    "cache-control": "private, max-age=300"
};

export async function downloadObject(ctx: StorageContext, key: string): Promise<Response> {
    const object = await ctx.bucket.get(key);
    if (!object) throw new HttpError(404, "file_not_found", `File not found: ${key}`);
    return new Response(object.body, {
        headers: {
            ...FILE_SECURITY_HEADERS,
            "content-type": object.httpMetadata?.contentType ?? "application/octet-stream",
            "content-length": String(object.size),
            etag: object.httpEtag
        }
    });
}

export async function objectMetadata(ctx: StorageContext, key: string): Promise<Response> {
    const object = await ctx.bucket.head(key);
    if (!object) throw new HttpError(404, "file_not_found", `File not found: ${key}`);
    return jsonResponse(toMetadata(ctx, object));
}

export async function deleteObject(ctx: StorageContext, key: string): Promise<Response> {
    await ctx.bucket.delete(key);
    return jsonResponse({ ok: true });
}

export async function listObjects(ctx: StorageContext, url: URL): Promise<Response> {
    const rawPrefix = url.searchParams.get("prefix") ?? "";
    const prefix = rawPrefix === "" || rawPrefix.endsWith("/") ? rawPrefix : rawPrefix + "/";
    if (prefix) validateKey(prefix);
    const limitParam = url.searchParams.get("limit");
    const limit = limitParam ? Math.min(Math.max(parseInt(limitParam, 10) || 1000, 1), 1000) : 1000;

    const result = await ctx.bucket.list({
        prefix: prefix || undefined,
        delimiter: "/",
        cursor: url.searchParams.get("cursor") ?? undefined,
        limit
    });
    const item = (key: string): StorageItem => ({ bucket: ctx.bucketName, fullPath: key, name: lastSegment(key) });
    const body: StorageListResponse = {
        items: result.objects.map(o => item(o.key)),
        prefixes: result.delimitedPrefixes.map(p => item(p.endsWith("/") ? p.slice(0, -1) : p)),
        nextPageToken: result.truncated ? result.cursor : undefined
    };
    return jsonResponse(body);
}
