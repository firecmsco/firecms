import React from "react";
import { Button, CenteredView, Typography } from "@firecms/ui";
import { CloudflareAccessAuthController } from "../client/useCloudflareAccessAuthController.js";

export interface CloudflareAccessDeniedViewProps {
    authController: CloudflareAccessAuthController;
    /** Optional logo shown above the message. */
    logo?: string;
}

/**
 * Shown when the Worker does not recognise the visitor. With Access in front of the
 * app this means Access is misconfigured or the session ended; locally it usually
 * means FIRECMS_DEV_USER is missing from `.dev.vars`.
 */
export function CloudflareAccessDeniedView({ authController, logo }: CloudflareAccessDeniedViewProps) {
    const local = typeof window !== "undefined" && ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
    const error = authController.authError instanceof Error ? authController.authError.message : undefined;

    return (
        <CenteredView maxWidth={"md"} className={"flex flex-col gap-4 items-center text-center"}>
            {logo && <img src={logo} alt={"Logo"} className={"w-24 h-24"}/>}
            <Typography variant={"h5"}>
                {error ? "Could not reach the CMS" : "You are not signed in"}
            </Typography>
            {error && <Typography variant={"body2"} color={"secondary"}>{error}</Typography>}
            <Typography variant={"body1"}>
                {local
                    ? <>For local development, set <code>FIRECMS_DEV_USER</code> in <code>.dev.vars</code> and restart the dev server.</>
                    : <>This CMS is protected by Cloudflare Access. Sign in again, or ask an administrator to add you to the Access policy.</>}
            </Typography>
            <Button variant={"filled"} onClick={() => window.location.reload()}>
                Sign in again
            </Button>
        </CenteredView>
    );
}
