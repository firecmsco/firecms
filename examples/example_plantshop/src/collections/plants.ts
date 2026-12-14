import { buildCollection } from "@firecms/core";
import { demoPermissions, isAdmin } from "../roles";

type Variant = {
    pot_size: string;
    price: number;
    stock: number;
    sku?: string;
};

const variantsCollection = buildCollection<Variant>({
    id: "variants",
    // Child table: rows whose plant_id (foreign key to plants) is the open plant.
    path: "plant_variants",
    name: "Variants",
    singularName: "Variant",
    permissions: demoPermissions,
    customId: true,
    properties: {
        pot_size: {
            name: "Pot size",
            dataType: "string",
            validation: { required: true },
            enumValues: {
                "8 cm": "8 cm",
                "12 cm": "12 cm",
                "14 cm": "14 cm",
                "17 cm": "17 cm",
                "21 cm": "21 cm"
            }
        },
        price: {
            name: "Price",
            dataType: "number",
            validation: { required: true, min: 0 }
        },
        stock: {
            name: "Stock",
            dataType: "number",
            validation: { required: true, min: 0, integer: true }
        },
        sku: {
            name: "SKU",
            dataType: "string",
            // Checked against D1 before saving (sku is UNIQUE in the table too).
            validation: { unique: true }
        }
    }
});

type Plant = {
    name: string;
    latin_name?: string;
    description?: string;
    category_id?: any;
    price: number;
    currency: string;
    published: boolean;
    light?: string;
    watering?: string;
    difficulty?: string;
    pet_friendly: boolean;
    height_cm?: number;
    tags?: string[];
    care?: { temperature_min?: number, temperature_max?: number, humidity?: string };
    main_image?: string;
    created_at?: Date;
    updated_at?: Date;
};

export const plantsCollection = buildCollection<Plant>({
    id: "plants",
    path: "plants",
    name: "Plants",
    singularName: "Plant",
    permissions: demoPermissions,
    group: "Catalogue",
    icon: "local_florist",
    // The slug is the id: it is the plant's URL in the shop.
    customId: true,
    // Uses plants_fts (migrations/0003_plants_search.sql): try "trail" or "dracaena".
    textSearchEnabled: true,
    subcollections: [variantsCollection],
    propertiesOrder: ["main_image", "name", "latin_name", "category_id", "published", "price", "currency", "light", "watering", "difficulty", "pet_friendly", "height_cm", "tags", "care", "description", "created_at", "updated_at"],
    properties: {
        // Uploads are for admins: demo users see the photo but cannot replace it.
        main_image: ({ authController }) => ({
            name: "Photo",
            dataType: "string",
            readOnly: !isAdmin(authController),
            storage: {
                storagePath: "images/plants",
                acceptedFiles: ["image/*"],
                maxSize: 5 * 1024 * 1024
            }
        }),
        name: {
            name: "Name",
            dataType: "string",
            validation: { required: true }
        },
        latin_name: {
            name: "Latin name",
            dataType: "string"
        },
        category_id: {
            name: "Category",
            dataType: "reference",
            path: "categories",
            previewProperties: ["name"]
        },
        published: {
            name: "Published",
            description: "Listed in the shop",
            dataType: "boolean"
        },
        price: {
            name: "From price",
            dataType: "number",
            validation: { required: true, min: 0 }
        },
        currency: {
            name: "Currency",
            dataType: "string",
            enumValues: { EUR: "Euro", USD: "US dollar", GBP: "Pound sterling" }
        },
        light: {
            name: "Light",
            dataType: "string",
            enumValues: [
                { id: "low", label: "Low", color: "grayLight" },
                { id: "medium", label: "Medium", color: "yellowLighter" },
                { id: "bright", label: "Bright, indirect", color: "yellowLight" },
                { id: "direct", label: "Direct sun", color: "orangeLight" }
            ]
        },
        watering: {
            name: "Watering",
            dataType: "string",
            enumValues: [
                { id: "weekly", label: "Weekly", color: "blueLight" },
                { id: "biweekly", label: "Every two weeks", color: "blueLighter" },
                { id: "monthly", label: "Monthly", color: "cyanLighter" }
            ]
        },
        difficulty: {
            name: "Difficulty",
            dataType: "string",
            enumValues: [
                { id: "easy", label: "Easy", color: "greenLight" },
                { id: "medium", label: "Medium", color: "yellowLight" },
                { id: "expert", label: "Expert", color: "redLight" }
            ]
        },
        pet_friendly: {
            name: "Pet friendly",
            dataType: "boolean"
        },
        height_cm: {
            name: "Height (cm)",
            dataType: "number",
            validation: { min: 0, integer: true }
        },
        tags: {
            name: "Tags",
            description: "JSON array in a TEXT column",
            dataType: "array",
            of: { dataType: "string" }
        },
        care: {
            name: "Care",
            description: "JSON object in a TEXT column",
            dataType: "map",
            properties: {
                temperature_min: { name: "Min temperature (°C)", dataType: "number" },
                temperature_max: { name: "Max temperature (°C)", dataType: "number" },
                humidity: {
                    name: "Humidity",
                    dataType: "string",
                    enumValues: { low: "Low", medium: "Medium", high: "High" }
                }
            }
        },
        description: {
            name: "Description",
            dataType: "string",
            markdown: true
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
