import { useCallback, useEffect, useMemo, useState } from "react";
import { AuthController, Role, User } from "@firecms/core";
import { WireUser } from "../shared/wire.js";
import { createApiClient, FireCMSApiError } from "./api.js";

export interface CloudflareAccessAuthControllerOptions {
    /** Where the FireCMS Worker API is mounted. Defaults to `/api/firecms`. */
    baseUrl?: string;
    /** Where sign-out sends the browser. Defaults to Access's `/cdn-cgi/access/logout`. */
    logoutUrl?: string;
}

export type CloudflareAccessUser = User & { roles: Role[] };

export type CloudflareAccessAuthController = AuthController<CloudflareAccessUser> & {
    /** Reload the signed-in user from the Worker. */
    refresh: () => Promise<void>;
};

function toRole(id: string): Role {
    return { id, name: id, isAdmin: id === "admin" };
}

function toUser(user: WireUser): CloudflareAccessUser {
    return {
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        photoURL: null,
        providerId: "cloudflare-access",
        isAnonymous: false,
        roles: user.roles.map(toRole)
    };
}

function isLocalhost(): boolean {
    return typeof window !== "undefined" && ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
}

/**
 * FireCMS auth for apps behind Cloudflare Access. There is no login screen: Access
 * signs people in before the app loads, and the Worker reports who they are.
 * A `null` user after loading means the Worker refused the request; show
 * `CloudflareAccessDeniedView`.
 */
export function useCloudflareAccessAuthController(options: CloudflareAccessAuthControllerOptions = {}): CloudflareAccessAuthController {
    const api = useMemo(() => createApiClient(options.baseUrl), [options.baseUrl]);
    const [user, setUser] = useState<CloudflareAccessUser | null>(null);
    const [initialLoading, setInitialLoading] = useState(true);
    const [authLoading, setAuthLoading] = useState(false);
    const [authError, setAuthError] = useState<unknown>(undefined);
    const [extra, setExtra] = useState<any>(undefined);

    const refresh = useCallback(async () => {
        setAuthLoading(true);
        try {
            const response = await api.get<{ user: WireUser }>("/me");
            setUser(toUser(response.user));
            setAuthError(undefined);
        } catch (e) {
            setUser(null);
            // 401 is "not signed in", not an error; anything else is worth showing.
            setAuthError(e instanceof FireCMSApiError && e.status === 401 ? undefined : e);
        } finally {
            setAuthLoading(false);
            setInitialLoading(false);
        }
    }, [api]);

    useEffect(() => {
        refresh();
    }, [refresh]);

    const signOut = useCallback(async () => {
        setUser(null);
        if (!isLocalhost()) {
            // Ends the Access session; Access asks for sign-in again on the next visit.
            window.location.assign(options.logoutUrl ?? "/cdn-cgi/access/logout");
        }
    }, [options.logoutUrl]);

    return useMemo(() => ({
        user,
        initialLoading,
        authLoading,
        authError,
        signOut,
        // Same-origin requests carry the Access cookie; there is no token to hand out.
        getAuthToken: async () => "",
        loginSkipped: false,
        extra,
        setExtra,
        setUser: (u: CloudflareAccessUser | null) => setUser(u),
        setUserRoles: (roles: Role[]) => setUser(current => current ? { ...current, roles } : current),
        refresh
    }), [user, initialLoading, authLoading, authError, signOut, extra, refresh]);
}
