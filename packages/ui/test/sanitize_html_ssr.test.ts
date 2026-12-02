/**
 * @jest-environment node
 */
import { sanitizeHtml } from "../src/util/sanitize_html";

// Without a DOM, DOMPurify returns its input unchanged; the server-rendered
// markup must not carry the payload either.
describe("sanitizeHtml without a DOM", () => {
    it("escapes the whole string", () => {
        expect(sanitizeHtml("<p>hi <img src=x onerror=alert(1)></p>"))
            .toBe("&lt;p&gt;hi &lt;img src=x onerror=alert(1)&gt;&lt;/p&gt;");
    });
});
