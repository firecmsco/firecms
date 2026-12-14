// Puts the demo plant images into R2: `pnpm db:images` for the local bucket,
// `node scripts/upload-images.mjs --remote` for the deployed one.
// The plants table points at these keys (images/plants/<file>).
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const BUCKET = "firecms-plantshop-files";
const dir = new URL("../seed/images/", import.meta.url).pathname;
const target = process.argv.includes("--remote") ? "--remote" : "--local";

for (const file of readdirSync(dir).filter(f => f.endsWith(".svg"))) {
    const key = `images/plants/${file}`;
    execFileSync("npx", [
        "wrangler", "r2", "object", "put", `${BUCKET}/${key}`,
        "--file", join(dir, file),
        "--content-type", "image/svg+xml",
        target
    ], { stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
    console.log(`uploaded ${key} (${target.slice(2)})`);
}
