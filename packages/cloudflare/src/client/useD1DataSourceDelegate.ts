import { useEffect, useMemo } from "react";
import {
    DataSourceDelegate,
    DeleteEntityProps,
    Entity,
    EntityCollection,
    FetchCollectionDelegateProps,
    FetchEntityProps,
    FilterValues,
    ListenCollectionDelegateProps,
    ListenEntityProps,
    SaveEntityDelegateProps
} from "@firecms/core";
import { QueryRequest, RealtimeChange, WireEntity } from "../shared/wire.js";
import { ApiClient, createApiClient } from "./api.js";
import { createRealtimeClient, RealtimeClient, RealtimeOptions } from "./realtime.js";
import { decodeValue, encodeValue, encodeValues, reviveValues } from "./values.js";

export interface D1DataSourceDelegateOptions {
    /** Where the FireCMS Worker API is mounted. Defaults to `/api/firecms`. */
    baseUrl?: string;
    /** Live updates through the FireCMSRealtime Durable Object. On by default. */
    realtime?: boolean | RealtimeOptions;
}

export type D1DataSourceDelegate = DataSourceDelegate & {
    /** Stop realtime connections. The hook does this on unmount. */
    close(): void;
};

const REFRESH_DEBOUNCE_MS = 120;

function tableOf(path: string, pathSegments?: string[]): string {
    const segments = pathSegments ?? path.split("/").filter(Boolean);
    return segments[segments.length - 1];
}

function toEntity<M extends Record<string, any>>(wire: WireEntity, collection?: EntityCollection<any, any> | { properties?: unknown }): Entity<M> {
    return {
        id: wire.id,
        path: wire.path,
        pathSegments: wire.pathSegments,
        values: reviveValues(wire.values, collection?.properties as Record<string, unknown> | undefined) as M
    };
}

function encodeFilter(filter?: FilterValues<string>): QueryRequest["filter"] {
    if (!filter) return undefined;
    const out: NonNullable<QueryRequest["filter"]> = {};
    for (const [key, entry] of Object.entries(filter)) {
        if (!entry) continue;
        const [op, value] = entry;
        out[key] = [op, encodeValue(value)];
    }
    return out;
}

/** Run `fn` at most once per burst of calls. */
function debounced(fn: () => void, ms: number) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const call = () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
            timer = undefined;
            fn();
        }, ms);
    };
    call.cancel = () => timer && clearTimeout(timer);
    return call;
}

/**
 * A FireCMS {@link DataSourceDelegate} backed by Cloudflare D1, through the FireCMS
 * Worker API (`@firecms/cloudflare/worker`). Not a hook: use it outside React, or use
 * {@link useD1DataSourceDelegate}.
 */
export function createD1DataSourceDelegate(options: D1DataSourceDelegateOptions = {}): D1DataSourceDelegate {
    const api: ApiClient = createApiClient(options.baseUrl);
    const realtimeOptions = typeof options.realtime === "object" ? options.realtime : { enabled: options.realtime ?? true };
    const realtime: RealtimeClient = createRealtimeClient(api, realtimeOptions);

    const fetchCollection = async <M extends Record<string, any>>({
        path,
        pathSegments,
        collection,
        filter,
        limit,
        orderBy,
        order,
        searchString
    }: FetchCollectionDelegateProps<M>): Promise<Entity<M>[]> => {
        const body: QueryRequest = {
            path,
            pathSegments,
            filter: encodeFilter(filter as FilterValues<string>),
            limit,
            orderBy,
            order,
            searchString
        };
        const { entities } = await api.post<{ entities: WireEntity[] }>("/data/query", body);
        return entities.map(e => toEntity<M>(e, collection));
    };

    const fetchEntity = async <M extends Record<string, any>>({
        path,
        pathSegments,
        entityId,
        collection
    }: FetchEntityProps<M>): Promise<Entity<M> | undefined> => {
        const { entity } = await api.post<{ entity: WireEntity | null }>("/data/get", { path, pathSegments, entityId });
        return entity ? toEntity<M>(entity, collection) : undefined;
    };

    return {
        key: "cloudflare_d1",
        initialised: true,

        fetchCollection,

        listenCollection<M extends Record<string, any>>(props: ListenCollectionDelegateProps<M>): () => void {
            let active = true;
            const load = () => fetchCollection<M>(props)
                .then(entities => active && props.onUpdate(entities))
                .catch(e => active && props.onError?.(e));
            const refresh = debounced(load, REFRESH_DEBOUNCE_MS);
            load();
            const unsubscribe = realtime.subscribe(tableOf(props.path, props.pathSegments), () => refresh());
            return () => {
                active = false;
                refresh.cancel();
                unsubscribe();
            };
        },

        fetchEntity,

        listenEntity<M extends Record<string, any>>(props: ListenEntityProps<M>): () => void {
            let active = true;
            const load = () => fetchEntity<M>(props)
                .then(entity => active && props.onUpdate(entity as Entity<M>))
                .catch(e => active && props.onError?.(e));
            const refresh = debounced(load, REFRESH_DEBOUNCE_MS);
            load();
            const unsubscribe = realtime.subscribe(tableOf(props.path, props.pathSegments), (change?: RealtimeChange) => {
                if (!change || change.id === props.entityId) refresh();
            });
            return () => {
                active = false;
                refresh.cancel();
                unsubscribe();
            };
        },

        async saveEntity<M extends Record<string, any>>({
            path,
            pathSegments,
            entityId,
            values,
            collection,
            status
        }: SaveEntityDelegateProps<M>): Promise<Entity<M>> {
            // `values` arrive already encoded: FireCMS core runs cmsToDelegateModel first.
            const { entity } = await api.post<{ entity: WireEntity }>("/data/save", {
                path,
                pathSegments,
                entityId,
                values,
                status
            });
            realtime.notifyLocal({ type: "change", table: tableOf(path, pathSegments), id: entity.id, op: "save" });
            return toEntity<M>(entity, collection);
        },

        async deleteEntity<M extends Record<string, any>>({ entity, pathSegments }: DeleteEntityProps<M>): Promise<void> {
            const segments = pathSegments ?? entity.pathSegments;
            await api.post("/data/delete", { path: entity.path, pathSegments: segments, entityId: entity.id });
            realtime.notifyLocal({ type: "change", table: tableOf(entity.path, segments), id: entity.id, op: "delete" });
        },

        async checkUniqueField(path: string, name: string, value: any, entityId?: string, _collection?: EntityCollection, pathSegments?: string[]): Promise<boolean> {
            const { unique } = await api.post<{ unique: boolean }>("/data/unique", {
                path,
                pathSegments,
                field: name,
                value: encodeValue(value),
                entityId
            });
            return unique;
        },

        /**
         * A random id for new entities. Tables with an INTEGER PRIMARY KEY ignore it and
         * let SQLite assign the id; the saved entity comes back with the real one.
         */
        generateEntityId(): string {
            return crypto.randomUUID();
        },

        async countEntities<M extends Record<string, any>>({ path, pathSegments, filter, orderBy, order, searchString }: FetchCollectionDelegateProps<M>): Promise<number> {
            const { count } = await api.post<{ count: number }>("/data/count", {
                path,
                pathSegments,
                filter: encodeFilter(filter as FilterValues<string>),
                orderBy,
                order,
                searchString
            });
            return count;
        },

        // SQL can combine any filters and sort; no composite indexes to declare.
        isFilterCombinationValid: () => true,

        currentTime: () => new Date(),

        delegateToCMSModel: (data: any) => decodeValue(data),

        cmsToDelegateModel: (data: any) => encodeValues(data),

        // Search runs in SQL (FTS5 or LIKE); nothing to prepare.
        initTextSearch: async () => true,

        close: () => realtime.close()
    };
}

/**
 * FireCMS data on Cloudflare D1.
 *
 * ```tsx
 * const dataSourceDelegate = useD1DataSourceDelegate();
 * ```
 */
export function useD1DataSourceDelegate(options: D1DataSourceDelegateOptions = {}): D1DataSourceDelegate {
    const realtimeKey = JSON.stringify(options.realtime ?? true);
    const delegate = useMemo(
        () => createD1DataSourceDelegate(options),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [options.baseUrl, realtimeKey]
    );
    useEffect(() => () => delegate.close(), [delegate]);
    return delegate;
}
