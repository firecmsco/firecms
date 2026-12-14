/**
 * Restores the demo data from seed/seed.sql. Runs nightly from the admin Worker's
 * cron trigger (wrangler.jsonc), so demo visitors' edits last a day at most.
 *
 * Everything runs in one D1 batch, which is a single transaction: visitors see either
 * the old data or the fresh seed, never an empty shop. Images in R2 are left alone;
 * demo users cannot upload or delete them.
 */
const TABLES_CHILDREN_FIRST = ["order_items", "orders", "plant_variants", "plants", "categories"];

export function seedStatements(seedSql: string): string[] {
    return seedSql
        .split("\n")
        .filter(line => !line.trim().startsWith("--"))
        .join("\n")
        // Statements end with ";" at the end of a line; values never do.
        .split(/;\s*(?:\n|$)/)
        .map(s => s.trim())
        .filter(Boolean);
}

export async function resetDemoData(db: D1Database, seedSql: string): Promise<void> {
    const statements = seedStatements(seedSql);
    await db.batch([
        ...TABLES_CHILDREN_FIRST.map(table => db.prepare(`DELETE FROM "${table}"`)),
        ...statements.map(sql => db.prepare(sql))
    ]);
    console.log(`[plantshop] demo data reset: ${statements.length} seed statements`);
}
