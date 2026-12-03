import { EntityReference, GeoPoint, Vector } from "@firecms/core";
import { isTagged, TYPE_KEY } from "../shared/wire.js";

/**
 * CMS value → wire value. Dates, references, geopoints and vectors become tagged
 * objects the Worker knows how to store.
 */
export function encodeValue(value: unknown): unknown {
    if (value === undefined || value === null) return value;
    if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? null : { [TYPE_KEY]: "date", value: value.toISOString() };
    }
    if (value instanceof EntityReference || isReferenceLike(value)) {
        return { [TYPE_KEY]: "reference", id: String((value as EntityReference).id), path: (value as EntityReference).path };
    }
    if (value instanceof GeoPoint) {
        return { [TYPE_KEY]: "geopoint", latitude: value.latitude, longitude: value.longitude };
    }
    if (value instanceof Vector) {
        return { [TYPE_KEY]: "vector", value: value.value };
    }
    if (Array.isArray(value)) return value.map(v => encodeValue(v) ?? null);
    if (typeof value === "object") {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
            const encoded = encodeValue(v);
            if (encoded !== undefined) out[k] = encoded;
        }
        return out;
    }
    return value;
}

/**
 * Top-level values for a save. An `undefined` property means "cleared", which in a
 * table is NULL; JSON would otherwise drop the key and leave the old value in place.
 */
export function encodeValues(values: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(values ?? {})) {
        out[k] = v === undefined ? null : encodeValue(v);
    }
    return out;
}

/**
 * Wire value → CMS value, for tagged values only. Used where no collection schema is
 * at hand.
 */
export function decodeValue(value: unknown): unknown {
    if (value === null || value === undefined || typeof value !== "object") return value;
    if (isTagged(value)) {
        switch (value[TYPE_KEY]) {
            case "date":
                return new Date(value.value);
            case "reference":
                return new EntityReference(value.id, value.path);
            case "geopoint":
                return new GeoPoint(value.latitude, value.longitude);
            case "vector":
                return new Vector(value.value);
        }
    }
    if (Array.isArray(value)) return value.map(decodeValue);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = decodeValue(v);
    return out;
}

type AnyProperty = { dataType?: string, properties?: Record<string, unknown>, of?: unknown, path?: string } | ((...args: any[]) => unknown);

/**
 * Row value → CMS value, guided by the collection's property definitions. SQLite has
 * no date, boolean or JSON types: a date column holds text or a number, a boolean 0/1,
 * a map a JSON string. The property says which one it is meant to be.
 */
export function reviveValues(values: Record<string, unknown>, properties?: Record<string, unknown>): Record<string, any> {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(values ?? {})) {
        out[key] = reviveValue(value, properties?.[key] as AnyProperty | undefined);
    }
    return out;
}

export function reviveValue(value: unknown, property: AnyProperty | undefined): unknown {
    if (value === null || value === undefined) return value;
    if (!property || typeof property === "function" || !property.dataType) return decodeValue(value);

    switch (property.dataType) {
        case "date":
            return reviveDate(value);
        case "boolean":
            if (typeof value === "number") return value !== 0;
            if (typeof value === "string") return value === "1" || value.toLowerCase() === "true";
            return value;
        case "number":
            if (typeof value === "string" && value.trim() !== "" && !Number.isNaN(Number(value))) return Number(value);
            return value;
        case "map": {
            const parsed = parseJsonString(value);
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return decodeValue(parsed);
            const subProperties = property.properties;
            return subProperties
                ? reviveValues(parsed as Record<string, unknown>, subProperties)
                : decodeValue(parsed);
        }
        case "array": {
            const parsed = parseJsonString(value);
            if (!Array.isArray(parsed)) return decodeValue(parsed);
            const of = property.of;
            if (Array.isArray(of)) return parsed.map((v, i) => reviveValue(v, of[i] as AnyProperty));
            if (of && typeof of === "object") return parsed.map(v => reviveValue(v, of as AnyProperty));
            return parsed.map(decodeValue);
        }
        case "reference":
            if (typeof value === "string" || typeof value === "number") {
                return new EntityReference(String(value), property.path ?? "");
            }
            if (isTagged(value)) return decodeValue(value);
            if (typeof value === "object" && "id" in (value as object)) {
                const v = value as { id: unknown, path?: string };
                return new EntityReference(String(v.id), v.path ?? property.path ?? "");
            }
            return value;
        case "geopoint": {
            const parsed = parseJsonString(value) as { latitude?: number, longitude?: number } | null;
            if (parsed && typeof parsed.latitude === "number" && typeof parsed.longitude === "number") {
                return new GeoPoint(parsed.latitude, parsed.longitude);
            }
            return decodeValue(parsed);
        }
        case "vector": {
            const parsed = parseJsonString(value);
            return Array.isArray(parsed) ? new Vector(parsed as number[]) : decodeValue(parsed);
        }
        default:
            return decodeValue(value);
    }
}

/**
 * Numbers below 1e11 are taken as seconds: as milliseconds they would all fall in
 * 1970, and as seconds they cover dates up to the year 5138.
 */
function reviveDate(value: unknown): unknown {
    if (value instanceof Date) return value;
    if (isTagged(value)) return decodeValue(value);
    if (typeof value === "number") return new Date(Math.abs(value) < 1e11 ? value * 1000 : value);
    if (typeof value === "string") {
        const time = Date.parse(value);
        return Number.isNaN(time) ? value : new Date(time);
    }
    return value;
}

function parseJsonString(value: unknown): unknown {
    if (typeof value !== "string") return value;
    try {
        return JSON.parse(value);
    } catch {
        return value;
    }
}

function isReferenceLike(value: unknown): boolean {
    return typeof value === "object" && value !== null
        && typeof (value as { isEntityReference?: unknown }).isEntityReference === "function"
        && (value as { isEntityReference: () => boolean }).isEntityReference();
}
