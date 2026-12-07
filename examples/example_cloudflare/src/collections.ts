import { buildCollection } from "@firecms/core";

/**
 * Collections for the tables in migrations/. Property keys are column names.
 * You can also generate these from the database with `useD1Collections()`.
 */

type Category = {
    name: string;
    description?: string;
};

export const categoriesCollection = buildCollection<Category>({
    id: "categories",
    path: "categories", // table name
    name: "Categories",
    singularName: "Category",
    icon: "category",
    textSearchEnabled: true,
    properties: {
        name: {
            name: "Name",
            dataType: "string",
            validation: { required: true }
        },
        description: {
            name: "Description",
            dataType: "string",
            multiline: true
        }
    }
});

type ProductLocale = {
    locale: string;
    title?: string;
    description?: string;
};

const localesCollection = buildCollection<ProductLocale>({
    id: "locales",
    // The child table. FireCMS shows it under each product, filtered by
    // product_locales.product_id (the foreign key to products).
    path: "product_locales",
    name: "Locales",
    singularName: "Locale",
    customId: true,
    properties: {
        locale: {
            name: "Locale",
            dataType: "string",
            validation: { required: true },
            enumValues: {
                es: "Spanish",
                de: "German",
                fr: "French",
                it: "Italian"
            }
        },
        title: {
            name: "Title",
            dataType: "string"
        },
        description: {
            name: "Description",
            dataType: "string",
            multiline: true
        }
    }
});

type Product = {
    name: string;
    description?: string;
    price: number;
    currency: string;
    available: boolean;
    tags?: string[];
    metadata?: { sku?: string, weight_grams?: number };
    category_id?: any;
    main_image?: string;
    released_at?: Date;
    created_at?: Date;
    updated_at?: Date;
};

export const productsCollection = buildCollection<Product>({
    id: "products",
    path: "products",
    name: "Products",
    singularName: "Product",
    icon: "shopping_cart",
    // Uses the products_fts FTS5 table from migrations/0002_products_search.sql.
    textSearchEnabled: true,
    subcollections: [localesCollection],
    propertiesOrder: ["main_image", "name", "category_id", "price", "currency", "available", "tags", "description", "metadata", "released_at", "created_at", "updated_at"],
    properties: {
        name: {
            name: "Name",
            dataType: "string",
            validation: { required: true }
        },
        description: {
            name: "Description",
            dataType: "string",
            markdown: true
        },
        price: {
            name: "Price",
            dataType: "number",
            validation: { required: true, min: 0 }
        },
        currency: {
            name: "Currency",
            dataType: "string",
            enumValues: {
                EUR: "Euro",
                USD: "US dollar",
                GBP: "Pound sterling"
            }
        },
        available: {
            name: "Available",
            dataType: "boolean"
        },
        tags: {
            name: "Tags",
            description: "Stored as a JSON array in a TEXT column",
            dataType: "array",
            of: { dataType: "string" }
        },
        metadata: {
            name: "Metadata",
            description: "Stored as a JSON object in a TEXT column",
            dataType: "map",
            properties: {
                sku: { name: "SKU", dataType: "string" },
                weight_grams: { name: "Weight (g)", dataType: "number" }
            }
        },
        category_id: {
            name: "Category",
            description: "INTEGER foreign key to categories",
            dataType: "reference",
            path: "categories",
            previewProperties: ["name"]
        },
        main_image: {
            name: "Main image",
            description: "Uploaded to R2; the column holds the object key",
            dataType: "string",
            storage: {
                storagePath: "images/products",
                acceptedFiles: ["image/*"],
                maxSize: 5 * 1024 * 1024
            }
        },
        released_at: {
            name: "Released",
            dataType: "date",
            mode: "date"
        },
        created_at: {
            name: "Created",
            dataType: "date",
            autoValue: "on_create",
            readOnly: true
        },
        updated_at: {
            name: "Updated",
            dataType: "date",
            autoValue: "on_update",
            readOnly: true
        }
    }
});
