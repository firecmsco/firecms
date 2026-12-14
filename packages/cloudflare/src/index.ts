/**
 * `@firecms/cloudflare`: the browser half. Hooks that connect FireCMS to the FireCMS
 * Worker API (`@firecms/cloudflare/worker`) running D1, R2, a realtime Durable Object
 * and Cloudflare Access.
 */
export * from "./client/useD1DataSourceDelegate.js";
export * from "./client/useR2StorageSource.js";
export * from "./client/useCloudflareAccessAuthController.js";
export * from "./client/collectionsFromSchema.js";
export { createApiClient, FireCMSApiError } from "./client/api.js";
export type { ApiClient } from "./client/api.js";
export type { RealtimeOptions } from "./client/realtime.js";
export { encodeValue, encodeValues, decodeValue, reviveValues } from "./client/values.js";
export * from "./components/CloudflareAccessDeniedView.js";
export type {
    WireSchema,
    WireTable,
    WireColumn,
    WireUser,
    RealtimeChange
} from "./shared/wire.js";
