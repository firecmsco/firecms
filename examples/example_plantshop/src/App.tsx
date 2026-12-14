import React, { useMemo } from "react";

import "typeface-rubik";
import "@fontsource/jetbrains-mono";

import {
    AppBar,
    CircularProgressCenter,
    Drawer,
    FireCMS,
    FireCMSi18nProvider,
    ModeControllerProvider,
    NavigationRoutes,
    Scaffold,
    SideDialogs,
    SnackbarProvider,
    useBuildLocalConfigurationPersistence,
    useBuildModeController,
    useBuildNavigationController
} from "@firecms/core";
import { Button, Chip, OpenInNewIcon, Tooltip } from "@firecms/ui";
import {
    CloudflareAccessDeniedView,
    useCloudflareAccessAuthController,
    useD1DataSourceDelegate,
    useR2StorageSource
} from "@firecms/cloudflare";
import { categoriesCollection } from "./collections/categories";
import { plantsCollection } from "./collections/plants";
import { ordersCollection } from "./collections/orders";
import { isAdmin } from "./roles";

export default function App() {

    // All three talk to worker/index.ts, on the same origin under /api/firecms.
    const authController = useCloudflareAccessAuthController();
    const dataSourceDelegate = useD1DataSourceDelegate();
    const storageSource = useR2StorageSource();

    const modeController = useBuildModeController();
    const userConfigPersistence = useBuildLocalConfigurationPersistence();
    const collections = useMemo(() => [plantsCollection, categoriesCollection, ordersCollection], []);

    const navigationController = useBuildNavigationController({
        collections,
        authController,
        dataSourceDelegate
    });

    return (
        <FireCMSi18nProvider>
            <SnackbarProvider>
                <ModeControllerProvider value={modeController}>
                    <FireCMS
                        navigationController={navigationController}
                        authController={authController}
                        userConfigPersistence={userConfigPersistence}
                        dataSourceDelegate={dataSourceDelegate}
                        storageSource={storageSource}
                    >
                        {({ loading }) => {
                            if (loading || authController.initialLoading) {
                                return <CircularProgressCenter size={"large"}/>;
                            }
                            if (!authController.user) {
                                return <CloudflareAccessDeniedView authController={authController}/>;
                            }
                            return <Scaffold autoOpenDrawer={false}>
                                <AppBar
                                    title={"Plant shop"}
                                    endAdornment={<>
                                        {!isAdmin(authController) &&
                                            <Tooltip title={"Edit anything you like: the demo data is restored every night. Deleting and image uploads are off."}>
                                                <Chip colorScheme={"yellowLighter"} size={"small"}>Demo · resets nightly</Chip>
                                            </Tooltip>}
                                        <Button variant={"text"} component={"a"} href={"/shop/"} target={"_blank"}>
                                            View shop <OpenInNewIcon size={"small"}/>
                                        </Button>
                                    </>}/>
                                <Drawer/>
                                <NavigationRoutes/>
                                <SideDialogs/>
                            </Scaffold>;
                        }}
                    </FireCMS>
                </ModeControllerProvider>
            </SnackbarProvider>
        </FireCMSi18nProvider>
    );
}
