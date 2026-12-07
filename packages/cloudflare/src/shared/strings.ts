/**
 * Slash trimming without regular expressions: `/\/+$/` backtracks quadratically on
 * long runs of "/" that do not end the string, and these inputs can come from users.
 */

export function trimTrailingSlashes(value: string): string {
    let end = value.length;
    while (end > 0 && value.charCodeAt(end - 1) === 47 /* / */) end--;
    return value.slice(0, end);
}

export function trimLeadingSlashes(value: string): string {
    let start = 0;
    while (start < value.length && value.charCodeAt(start) === 47 /* / */) start++;
    return value.slice(start);
}

export function trimSlashes(value: string): string {
    return trimLeadingSlashes(trimTrailingSlashes(value));
}
