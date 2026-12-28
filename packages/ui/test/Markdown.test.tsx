/**
 * @jest-environment jsdom
 */
import React from "react";
import { render } from "@testing-library/react";
import { escapeHtml, Markdown } from "../src";

// Stored values a user with write access to a markdown field could save.
// Each one runs script when inserted as raw HTML.
const PAYLOADS = [
    "Great product! <img src=x onerror=\"window.__xss_fired=true\">",
    "<svg onload=\"window.__xss_fired=true\"></svg>",
    "<iframe src=\"javascript:window.__xss_fired=true\"></iframe>",
    "<a href=\"javascript:window.__xss_fired=true\">click</a>",
    "[click](javascript:window.__xss_fired=true)",
    "<details open ontoggle=\"window.__xss_fired=true\"></details>",
    "<script>window.__xss_fired=true</script>",
    "<form action=\"javascript:window.__xss_fired=true\"><button>go</button></form>"
];

function renderedHtml(source: string): string {
    const { container } = render(<Markdown source={source}/>);
    return container.innerHTML;
}

describe("Markdown", () => {

    it.each(PAYLOADS)("strips active content from %s", (payload) => {
        const html = renderedHtml(`# Product description\n\n${payload}`);
        expect(html).not.toMatch(/\son\w+=/i);
        expect(html).not.toMatch(/(href|src|action)="?javascript:/i);
        expect(html).not.toMatch(/<script|<iframe/i);
    });

    it("still renders markdown and the HTML the editor writes", () => {
        const html = renderedHtml("# Title\n\n**bold** [link](https://firecms.co)\n\n| a |\n|---|\n| one<br>two |");
        expect(html).toContain("<h1>Title</h1>");
        expect(html).toContain("<strong>bold</strong>");
        expect(html).toContain("<a href=\"https://firecms.co\">link</a>");
        expect(html).toContain("one<br>two");
    });

    it("escapes HTML", () => {
        expect(escapeHtml("<img src=x onerror='a'>&\"")).toBe("&lt;img src=x onerror=&#39;a&#39;&gt;&amp;&quot;");
    });
});
