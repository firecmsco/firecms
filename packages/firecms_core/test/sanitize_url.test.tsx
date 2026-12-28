/**
 * @jest-environment jsdom
 */
import { describe, expect, it, jest } from "@jest/globals";
import React from "react";
import { render } from "@testing-library/react";
import { sanitizeUrl } from "../src/preview/util";

jest.mock("../src/hooks/useTranslation", () => ({
    useTranslation: () => ({ t: (key: string) => key })
}));

// eslint-disable-next-line import/first
import { UrlComponentPreview } from "../src/preview/components/UrlComponentPreview";

// Ported from Corabase (packages/cms/test/sanitize-url.test.ts).
describe("sanitizeUrl", () => {
    it.each([
        ["https://example.com/x"],
        ["http://example.com/x"],
        ["mailto:someone@example.com"],
        ["tel:+31201234567"],
        ["/uploads/photo.png"],
        ["photo.png"],
        ["//cdn.example.com/photo.png"]
    ])("passes %s through", (url) => {
        expect(sanitizeUrl(url)).toBe(url);
    });

    it.each([
        ["javascript:alert(1)"],
        ["JaVaScRiPt:alert(1)"],
        ["  javascript:alert(1)  "],
        ["data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg=="],
        ["vbscript:msgbox(1)"],
        ["file:///etc/passwd"]
    ])("refuses %s", (url) => {
        expect(sanitizeUrl(url)).toBe("about:blank");
    });

    // Browsers strip these before parsing the scheme, so a blocklist misses them.
    it.each([
        ["a tab inside the scheme", "java\tscript:alert(1)"],
        ["a newline inside the scheme", "java\nscript:alert(1)"],
        ["a NUL inside the scheme", "java\u0000script:alert(1)"],
        ["a leading control character", "\u0001javascript:alert(1)"]
    ])("refuses %s", (_label, url) => {
        expect(sanitizeUrl(url)).toBe("about:blank");
    });

    // A browser does not percent-decode before parsing a scheme: this is a
    // relative path, not a javascript: link.
    it("treats a percent-encoded colon as part of a relative path", () => {
        expect(sanitizeUrl("javascript%3Aalert(1)")).toBe("javascript%3Aalert(1)");
    });

    it("turns an empty value into about:blank", () => {
        expect(sanitizeUrl(undefined)).toBe("about:blank");
        expect(sanitizeUrl("   ")).toBe("about:blank");
    });
});

describe("UrlComponentPreview", () => {
    it.each([undefined, "file"] as const)("does not link a stored javascript: URL (previewType %s)", (previewType) => {
        const { container } = render(
            <UrlComponentPreview url={"javascript:window.__xss_fired=true"} size={"small"} previewType={previewType}/>
        );
        const links = container.querySelectorAll("a");
        expect(links.length).toBeGreaterThan(0);
        links.forEach(a => expect(a.getAttribute("href")).toBe("about:blank"));
    });

    it("keeps an https link", () => {
        const { container } = render(<UrlComponentPreview url={"https://firecms.co"} size={"small"}/>);
        expect(container.querySelector("a")?.getAttribute("href")).toBe("https://firecms.co");
    });
});
