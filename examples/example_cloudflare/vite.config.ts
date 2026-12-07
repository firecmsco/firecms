// @ts-ignore
import path from "path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { cloudflare } from "@cloudflare/vite-plugin";
// @ts-ignore
import tailwindcss from "@tailwindcss/vite";

const packages = path.resolve(__dirname, "../../packages");

export default defineConfig({
    // One dev server for both halves: the CMS with HMR, and the Worker (wrangler.jsonc)
    // running in workerd with local D1, R2 and Durable Objects under .wrangler/state.
    plugins: [react(), tailwindcss(), cloudflare()],
    server: { port: 5184 },
    build: { target: "ESNEXT", sourcemap: true },
    optimizeDeps: { include: ["react/jsx-runtime"] },
    resolve: {
        // The packages' sources import these from their own node_modules; one copy each,
        // or the router and React contexts split in two.
        dedupe: ["react", "react-dom", "react-router", "react-router-dom"],
        // Workspace sources, so edits to the packages show up without a rebuild.
        alias: [
            { find: /^@firecms\/cloudflare\/worker$/, replacement: path.join(packages, "cloudflare/src/worker/index.ts") },
            { find: /^@firecms\/cloudflare$/, replacement: path.join(packages, "cloudflare/src/index.ts") },
            { find: "@firecms/core", replacement: path.join(packages, "firecms_core/src") },
            { find: "@firecms/ui", replacement: path.join(packages, "ui/src") },
            { find: "@firecms/formex", replacement: path.join(packages, "formex/src") }
        ]
    }
});
