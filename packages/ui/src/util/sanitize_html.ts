import DOMPurify from "dompurify";

const escapeMap: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
};

/**
 * Escape a string so it renders as text when inserted as HTML.
 * @group Utils
 */
export function escapeHtml(text: string): string {
    return text.replace(/[&<>"']/g, (c) => escapeMap[c]);
}

/**
 * Remove scripts, event handlers, `javascript:` URLs and other active content
 * from an HTML string, so it can be passed to `dangerouslySetInnerHTML`.
 *
 * Without a DOM (server-side rendering) the HTML cannot be parsed safely, so
 * the whole string is escaped and renders as text.
 * @group Utils
 */
export function sanitizeHtml(html: string): string {
    if (!DOMPurify.isSupported) {
        return escapeHtml(html);
    }
    return DOMPurify.sanitize(html);
}
