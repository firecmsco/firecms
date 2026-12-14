// @ts-ignore
import path from "path";
import { defineConfig } from "vite";

const isExternal = (id: string) => !id.startsWith(".") && !path.isAbsolute(id);

/**
 * Worker build: `@firecms/cloudflare/worker`. No React, no DOM, no FireCMS core.
 */
export default defineConfig(() => ({
    build: {
        emptyOutDir: false,
        lib: {
            entry: path.resolve(__dirname, "src/worker/index.ts"),
            formats: ["es"],
            fileName: () => "worker.es.js"
        },
        target: "ES2022",
        sourcemap: true,
        minify: false,
        rollupOptions: {
            external: isExternal
        }
    }
}));
