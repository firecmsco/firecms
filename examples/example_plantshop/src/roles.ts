import { AuthController, Permissions } from "@firecms/core";

/** Admins come from ADMIN_EMAILS on the Worker; everyone else Access lets in is "demo". */
export function isAdmin(authController: AuthController): boolean {
    return authController.user?.roles?.some((role: { id: string }) => role.id === "admin") ?? false;
}

/**
 * Demo users can browse, create and edit; deleting is for admins. The Worker enforces
 * the same rule, this only keeps the buttons honest.
 */
export const demoPermissions = ({ authController }: { authController: AuthController }): Permissions => ({
    read: true,
    create: true,
    edit: true,
    delete: isAdmin(authController)
});
