const BASE = "https://same-origin.invalid";
const DEFAULT_NEXT = "/learn";

/** The page that shows someone the invitations waiting for their address. */
export const INVITATIONS_PATH = "/invitations";

/**
 * Post-sign-in redirect target, restricted to same-origin relative paths.
 *
 * `next` comes from the query string, so anyone can craft a sign-in link that
 * would otherwise bounce the user to another site after they authenticate.
 * Browsers treat `//host` and `/\host` as protocol-relative, and the URL parser
 * strips tabs and newlines, so `/\t/host` collapses to `//host` too.
 */
export function safeNextPath(
  value: string | null | undefined,
  fallback: string = DEFAULT_NEXT,
): string {
  if (!value || !value.startsWith("/")) return fallback;
  if (value.startsWith("//") || value.startsWith("/\\")) return fallback;
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return fallback;
  // Belt and braces: whatever the browser would resolve it to must stay on this origin.
  try {
    const url = new URL(value, BASE);
    // `/.//host` stays here, but its path alone reads as another site.
    if (url.origin !== BASE || url.pathname.startsWith("//")) return fallback;
  } catch {
    return fallback;
  }
  return value;
}

/** A page of ours that carries on to `next` when it is done. */
export const withNext = (path: string, next: string) => `${path}?next=${encodeURIComponent(next)}`;

const isUnder = (pathname: string, prefixes: readonly string[]) =>
  prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));

/**
 * Where every way of signing in leads: by the waiting invitations, which send a person without any
 * straight on to `next`. Someone who opened an invitation's own link goes back to that one.
 */
export function afterSignInPath(value: string | null | undefined): string {
  const next = safeNextPath(value);
  const { pathname } = new URL(next, BASE);
  return isUnder(pathname, [INVITATIONS_PATH, "/accept-invitation"])
    ? next
    : withNext(INVITATIONS_PATH, next);
}

/** Where the waiting invitations send a person on to. Never back to themselves, so it cannot loop. */
export function invitationsNextPath(value: string | null | undefined): string {
  const next = safeNextPath(value);
  return isUnder(new URL(next, BASE).pathname, [INVITATIONS_PATH]) ? DEFAULT_NEXT : next;
}

/**
 * After an answer given from the list of waiting invitations: the ones still open, and then the page
 * the person was on their way to. Without one, a new member goes where the organization's people work.
 */
export function afterAnswerPath(next: string, joined?: string): string {
  const path = invitationsNextPath(next);
  return afterSignInPath(path === DEFAULT_NEXT && joined ? joined : path);
}

/** Public pages that someone who signs in or up from them wants to see again. */
const RETURN_TO = ["/courses", "/projects", "/c", "/cart", "/pricing"];

/** The sign-in or sign-up link on a public page. */
export function authHref(path: "/sign-in" | "/sign-up", pathname: string | null): string {
  return pathname && isUnder(pathname, RETURN_TO) ? withNext(path, pathname) : path;
}
