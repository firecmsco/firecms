// Vite (via @cloudflare/vite-plugin) inlines `?raw` imports as strings.
declare module "*.sql?raw" {
    const content: string;
    export default content;
}
