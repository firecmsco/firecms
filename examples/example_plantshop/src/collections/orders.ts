import { buildCollection } from "@firecms/core";
import { demoPermissions } from "../roles";

type OrderItem = {
    plant_id?: any;
    pot_size?: string;
    quantity: number;
    unit_price: number;
};

const itemsCollection = buildCollection<OrderItem>({
    id: "items",
    // Child table: rows whose order_id is the open order.
    path: "order_items",
    name: "Items",
    singularName: "Item",
    permissions: demoPermissions,
    properties: {
        plant_id: {
            name: "Plant",
            dataType: "reference",
            path: "plants",
            previewProperties: ["main_image", "name"]
        },
        pot_size: {
            name: "Pot size",
            dataType: "string"
        },
        quantity: {
            name: "Quantity",
            dataType: "number",
            validation: { required: true, min: 1, integer: true }
        },
        unit_price: {
            name: "Unit price",
            dataType: "number",
            validation: { required: true, min: 0 }
        }
    }
});

type Order = {
    status: string;
    total: number;
    currency: string;
    notes?: string;
    placed_at: Date;
    shipped_at?: Date;
};

/**
 * No customer details on purpose: this demo shows the data flow, not how to store
 * personal data.
 */
export const ordersCollection = buildCollection<Order>({
    id: "orders",
    path: "orders",
    name: "Orders",
    singularName: "Order",
    permissions: demoPermissions,
    group: "Sales",
    icon: "receipt_long",
    initialSort: ["placed_at", "desc"],
    subcollections: [itemsCollection],
    properties: {
        status: {
            name: "Status",
            dataType: "string",
            validation: { required: true },
            enumValues: [
                { id: "pending", label: "Pending", color: "grayLight" },
                { id: "paid", label: "Paid", color: "blueLight" },
                { id: "shipped", label: "Shipped", color: "purpleLight" },
                { id: "delivered", label: "Delivered", color: "greenLight" },
                { id: "cancelled", label: "Cancelled", color: "redLight" }
            ]
        },
        total: {
            name: "Total",
            dataType: "number",
            validation: { required: true, min: 0 }
        },
        currency: {
            name: "Currency",
            dataType: "string",
            enumValues: { EUR: "Euro", USD: "US dollar", GBP: "Pound sterling" }
        },
        placed_at: {
            name: "Placed",
            dataType: "date",
            validation: { required: true }
        },
        shipped_at: {
            name: "Shipped",
            dataType: "date"
        },
        notes: {
            name: "Notes",
            dataType: "string",
            multiline: true
        }
    }
});
