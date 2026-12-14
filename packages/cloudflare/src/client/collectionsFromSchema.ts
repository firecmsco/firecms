import { useEffect, useMemo, useState } from "react";
import { EntityCollection, Property } from "@firecms/core";
import { WireColumn, WireSchema, WireTable } from "../shared/wire.js";
import { createApiClient } from "./api.js";

export interface CollectionsFromSchemaOptions {
    /** Only build collections for these tables. Defaults to every table. */
    tables?: string[];
    /**
     * Adjust or replace a generated collection. Return `undefined` to leave the table out.
     */
    transform?: (collection: EntityCollection, table: WireTable) => EntityCollection | undefined;
}

function humanize(name: string): string {
    const spaced = name.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim();
    return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function propertyForColumn(column: WireColumn, table: WireTable, schema: WireSchema): Property | undefined {
    const type = column.type.toUpperCase();
    const name = humanize(column.name);
    const validation = column.notNull && !column.hasDefault ? { required: true } : undefined;

    const fk = table.foreignKeys.find(f => f.from === column.name);
    if (fk && schema.tables.some(t => t.name === fk.table)) {
        return { dataType: "reference", name, path: fk.table, validation };
    }
    if (type.includes("BOOL")) return { dataType: "boolean", name, validation };
    if (type.includes("DATE") || type.includes("TIME")) return { dataType: "date", name, validation };
    if (type.includes("JSON")) return { dataType: "map", name, keyValue: true, validation };

    switch (column.affinity) {
        case "INTEGER":
        case "REAL":
        case "NUMERIC":
            return { dataType: "number", name, validation };
        case "TEXT":
            return { dataType: "string", name, validation };
        default:
            // BLOB and untyped columns have no sensible form field.
            return undefined;
    }
}

/**
 * Build FireCMS collections from the D1 tables the Worker exposes: one collection per
 * table, a property per column, references from foreign keys, and subcollections for
 * child tables. A starting point: refine the result with `transform`, or copy it into
 * code and edit it there.
 */
export function buildCollectionsFromD1Schema(schema: WireSchema, options: CollectionsFromSchemaOptions = {}): EntityCollection[] {
    const build = (table: WireTable, parent?: WireTable): EntityCollection => {
        const properties: Record<string, Property> = {};
        for (const column of table.columns) {
            if (column.name === table.idColumn) continue;
            // The parent's id is implied by the subcollection path.
            if (parent && table.foreignKeys.some(f => f.from === column.name && f.table === parent.name)) continue;
            const property = propertyForColumn(column, table, schema);
            if (property) properties[column.name] = property;
        }

        const children = parent ? [] : schema.tables.filter(child =>
            child.name !== table.name && child.foreignKeys.filter(f => f.table === table.name).length === 1);

        return {
            id: table.name,
            path: table.name,
            name: humanize(table.name),
            properties,
            textSearchEnabled: true,
            subcollections: children.length > 0 ? children.map(child => build(child, table)) : undefined
        };
    };

    const wanted = options.tables ? schema.tables.filter(t => options.tables!.includes(t.name)) : schema.tables;
    return wanted.flatMap(table => {
        const collection = build(table);
        const transformed = options.transform ? options.transform(collection, table) : collection;
        return transformed ? [transformed] : [];
    });
}

/**
 * Load the Worker's view of the D1 schema and turn it into collections.
 * `collections` is `undefined` until loaded.
 */
export function useD1Collections(options: CollectionsFromSchemaOptions & { baseUrl?: string, enabled?: boolean } = {}): {
    collections?: EntityCollection[],
    schema?: WireSchema,
    error?: Error
} {
    const [schema, setSchema] = useState<WireSchema>();
    const [error, setError] = useState<Error>();
    const enabled = options.enabled ?? true;

    useEffect(() => {
        if (!enabled) return;
        let active = true;
        createApiClient(options.baseUrl).get<WireSchema>("/schema")
            .then(s => active && setSchema(s))
            .catch(e => active && setError(e));
        return () => {
            active = false;
        };
    }, [options.baseUrl, enabled]);

    const collections = useMemo(
        () => schema ? buildCollectionsFromD1Schema(schema, options) : undefined,
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [schema, options.transform, JSON.stringify(options.tables)]
    );
    return { collections, schema, error };
}
