/**
 * Post-sign-in redirect target, restricted to same-origin relative paths.
 *
 * `next` comes from the query string, so anyone can craft a sign-in link that
 * would otherwise bounce the user to another site after they authenticate.
 * Browsers treat `//host` and `/\host` as protocol-relative, and the URL parser
 * strips tabs and newlines, so `/\t/host` collapses to `//host` too.
 */
export function safeNextPath(value: string | null | undefined, fallback = "/learn"): string {
  if (!value || !value.startsWith("/")) return fallback;
  if (value.startsWith("//") || value.startsWith("/\\")) return fallback;
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return fallback;
  // Belt and braces: whatever the browser would resolve it to must stay on this origin.
  const base = "https://same-origin.invalid";
  try {
    if (new URL(value, base).origin !== base) return fallback;
  } catch {
    return fallback;
  }
  return value;
}
