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
import {
    CloudflareAccessDeniedView,
    useCloudflareAccessAuthController,
    useD1DataSourceDelegate,
    useR2StorageSource
} from "@firecms/cloudflare";
import { categoriesCollection, productsCollection } from "./collections";

export default function App() {

    // All three talk to the Worker in worker/index.ts, on the same origin under /api/firecms.
    const authController = useCloudflareAccessAuthController();
    const dataSourceDelegate = useD1DataSourceDelegate();
    const storageSource = useR2StorageSource();

    const modeController = useBuildModeController();
    const userConfigPersistence = useBuildLocalConfigurationPersistence();
    const collections = useMemo(() => [productsCollection, categoriesCollection], []);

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
                                <AppBar title={"FireCMS on Cloudflare"}/>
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
