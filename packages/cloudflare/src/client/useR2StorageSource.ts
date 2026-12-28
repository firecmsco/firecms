import { useMemo } from "react";
import {
    DownloadConfig,
    StorageListResult,
    StorageReference,
    StorageSource,
    UploadFileProps,
    UploadFileResult
} from "@firecms/core";
import { StorageListResponse, StorageMetadataResponse } from "../shared/wire.js";
import { trimLeadingSlashes, trimSlashes } from "../shared/strings.js";
import { ApiClient, CLIENT_HEADER, createApiClient, FireCMSApiError } from "./api.js";

export interface R2StorageSourceOptions {
    /** Where the FireCMS Worker API is mounted. Defaults to `/api/firecms`. */
    baseUrl?: string;
}

const PASSTHROUGH_URL = /^(https?:|data:|blob:)/i;

/** `r2://bucket/key` → `key`; anything else is already a key. */
export function storageKey(pathOrUrl: string): string {
    const match = /^r2:\/\/[^/]+\/(.+)$/.exec(pathOrUrl);
    return trimLeadingSlashes(match ? match[1] : pathOrUrl);
}

function makeReference(bucket: string, fullPath: string): StorageReference {
    const name = fullPath.substring(fullPath.lastIndexOf("/") + 1);
    const parentPath = fullPath.includes("/") ? fullPath.substring(0, fullPath.lastIndexOf("/")) : "";
    const ref: StorageReference = {
        bucket,
        fullPath,
        name,
        toString: () => `r2://${bucket}/${fullPath}`,
        get root() {
            return makeReference(bucket, "");
        },
        get parent() {
            return fullPath === "" ? null : makeReference(bucket, parentPath);
        }
    };
    return ref;
}

function upload(url: string, file: File, headers: Record<string, string>, onProgress?: (progress: number) => void): Promise<UploadFileResult> {
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("PUT", url);
        xhr.withCredentials = false;
        for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
        if (onProgress) {
            xhr.upload.onprogress = (event) => {
                if (event.lengthComputable) onProgress(event.loaded / event.total);
            };
        }
        xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) {
                resolve(JSON.parse(xhr.responseText));
            } else {
                let message = `Upload failed with HTTP ${xhr.status}`;
                let code = "http_" + xhr.status;
                try {
                    const body = JSON.parse(xhr.responseText);
                    message = body?.error?.message ?? message;
                    code = body?.error?.code ?? code;
                } catch {
                    // Not JSON.
                }
                reject(new FireCMSApiError(message, xhr.status, code));
            }
        };
        xhr.onerror = () => reject(new FireCMSApiError("Upload failed: network error", 0, "network"));
        xhr.send(file);
    });
}

/**
 * A FireCMS {@link StorageSource} backed by Cloudflare R2, through the FireCMS Worker.
 * Files are served by the Worker from the CMS origin, so they need no public bucket.
 */
export function createR2StorageSource(options: R2StorageSourceOptions = {}): StorageSource {
    const api: ApiClient = createApiClient(options.baseUrl);
    const objectUrl = (key: string) => api.url(`/storage/object?key=${encodeURIComponent(key)}`);

    return {
        async uploadFile({ file, fileName, path, metadata, onProgress }: UploadFileProps): Promise<UploadFileResult> {
            const name = fileName ?? file.name;
            const key = [path ? trimSlashes(path) : undefined, name].filter(Boolean).join("/");
            // `metadata` follows Firebase's SettableMetadata shape (contentType, customMetadata, ...),
            // which is what FireCMS storage properties pass.
            const headers: Record<string, string> = {
                ...CLIENT_HEADER,
                "content-type": metadata?.contentType || file.type || "application/octet-stream"
            };
            const custom = metadata?.customMetadata;
            if (custom && Object.keys(custom).length > 0) {
                headers["x-firecms-metadata"] = encodeURIComponent(JSON.stringify(custom));
            }
            return upload(objectUrl(key), file, headers, onProgress);
        },

        async getDownloadURL(pathOrUrl: string): Promise<DownloadConfig> {
            if (PASSTHROUGH_URL.test(pathOrUrl)) return { url: pathOrUrl };
            const key = storageKey(pathOrUrl);
            try {
                const metadata = await api.get<StorageMetadataResponse>(`/storage/metadata?key=${encodeURIComponent(key)}`);
                return { url: objectUrl(key), metadata };
            } catch (e) {
                if (e instanceof FireCMSApiError && e.status === 404) return { url: null, fileNotFound: true };
                throw e;
            }
        },

        async getFile(path: string): Promise<File | null> {
            const key = storageKey(path);
            try {
                const response = await api.request(`/storage/object?key=${encodeURIComponent(key)}`, { method: "GET" });
                const blob = await response.blob();
                return new File([blob], key.substring(key.lastIndexOf("/") + 1), { type: blob.type });
            } catch (e) {
                if (e instanceof FireCMSApiError && e.status === 404) return null;
                throw e;
            }
        },

        async deleteFile(path: string): Promise<void> {
            await api.request(`/storage/object?key=${encodeURIComponent(storageKey(path))}`, { method: "DELETE" });
        },

        async list(path: string, listOptions?: { maxResults?: number, pageToken?: string }): Promise<StorageListResult> {
            const params = new URLSearchParams({ prefix: storageKey(path) });
            if (listOptions?.maxResults) params.set("limit", String(listOptions.maxResults));
            if (listOptions?.pageToken) params.set("cursor", listOptions.pageToken);
            const body = await api.get<StorageListResponse>(`/storage/list?${params}`);
            return {
                items: body.items.map(i => makeReference(i.bucket, i.fullPath)),
                prefixes: body.prefixes.map(p => makeReference(p.bucket, p.fullPath)),
                nextPageToken: body.nextPageToken
            };
        }
    };
}

export function useR2StorageSource(options: R2StorageSourceOptions = {}): StorageSource {
    return useMemo(() => createR2StorageSource(options), [options.baseUrl]);
}
