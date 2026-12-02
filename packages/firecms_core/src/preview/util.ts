import { CollectionSize } from "../types/index.js";
import { PreviewSize } from "./PropertyPreviewProps.js";

/**
 * The schemes a preview link may use; everything else becomes `about:blank`.
 *
 * An allowlist, because a blocklist of scheme names can be walked around:
 * browsers strip tabs, newlines and other control characters from a URL before
 * parsing the scheme, so `java\tscript:alert(1)` navigates exactly as
 * `javascript:` does. React 18 only warns about a `javascript:` href and still
 * renders it, so a stored URL value would run as script when clicked.
 *
 * Relative URLs are allowed: a string with no scheme cannot carry one.
 */
const ALLOWED_URL_SCHEMES = new Set(["http:", "https:", "mailto:", "tel:"]);

/**
 * Make a stored value safe to use as a link `href`.
 * @group Preview components
 */
export function sanitizeUrl(url: string | undefined): string {
    if (!url) return "about:blank";

    // The characters a browser removes before it decides what the scheme is,
    // so this looks at the string the browser will act on.
    // eslint-disable-next-line no-control-regex
    const trimmed = url.trim().replace(/[\u0000-\u001F\u007F]/g, "");
    if (!trimmed) return "about:blank";

    // No scheme at all: a relative link.
    if (!/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return trimmed;

    try {
        // `new URL` normalizes case and encoding; the base only lets a
        // protocol-relative `//host/path` parse.
        const parsed = new URL(trimmed, "https://example.invalid");
        return ALLOWED_URL_SCHEMES.has(parsed.protocol) ? trimmed : "about:blank";
    } catch {
        return "about:blank";
    }
}

export const SMALL_THUMBNAIL = 40;
export const MEDIUM_THUMBNAIL = 100;
export const LARGE_THUMBNAIL = 200;

export function getThumbnailMeasure(size: PreviewSize): number {
    if (size === "small")
        return SMALL_THUMBNAIL;
    else if (size === "medium")
        return MEDIUM_THUMBNAIL;
    else if (size === "large")
        return LARGE_THUMBNAIL;
    else throw Error("Thumbnail size not mapped");
}

export function getPreviewSizeFrom(size: CollectionSize): PreviewSize {
    switch (size) {
        case "xs":
        case "s":
            return "small";
        case "m":
            return "medium";
        case "l":
        case "xl":
            return "large";
        default:
            throw Error("Missing mapping value in getPreviewSizeFrom: " + size);
    }
}
