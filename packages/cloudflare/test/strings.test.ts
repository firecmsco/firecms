import { describe, expect, it } from "@jest/globals";
import { trimLeadingSlashes, trimSlashes, trimTrailingSlashes } from "../src/shared/strings";

describe("slash trimming", () => {
    it("trims", () => {
        expect(trimTrailingSlashes("/api/firecms///")).toBe("/api/firecms");
        expect(trimLeadingSlashes("//images/a.png")).toBe("images/a.png");
        expect(trimSlashes("/images/products/")).toBe("images/products");
        expect(trimSlashes("///")).toBe("");
        expect(trimSlashes("")).toBe("");
    });

    it("stays linear on long runs of slashes", () => {
        const hostile = "/".repeat(200_000) + "x";
        const start = Date.now();
        expect(trimTrailingSlashes(hostile)).toBe(hostile);
        expect(trimSlashes(hostile)).toBe("x");
        expect(Date.now() - start).toBeLessThan(200);
    });
});
