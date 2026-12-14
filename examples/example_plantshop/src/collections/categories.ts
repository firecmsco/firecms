import { buildCollection } from "@firecms/core";
import { demoPermissions } from "../roles";

type Category = {
    name: string;
    description?: string;
};

export const categoriesCollection = buildCollection<Category>({
    id: "categories",
    path: "categories", // table name
    name: "Categories",
    singularName: "Category",
    permissions: demoPermissions,
    group: "Catalogue",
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
