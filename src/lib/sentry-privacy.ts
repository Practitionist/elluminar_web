/**
 * What Sentry may collect, shared by the browser, server and edge configs.
 *
 * An omitted `dataCollection` field means "collect it", so every field is stated.
 * The SDK's own filters do not reach tokens in URL paths (invitation and reset
 * links), so the hooks below remove those from everything sent.
 */

import type { init } from "@sentry/nextjs";

type InitOptions = NonNullable<Parameters<typeof init>[0]>;

const FILTERED = "[Filtered]";

/** Enough to tell a browser bug from a bot; nothing that identifies a person. */
const SAFE_REQUEST_HEADERS = ["user-agent", "content-type", "accept-language"];

export const SENTRY_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: { request: { allow: SAFE_REQUEST_HEADERS }, response: false },
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  databaseQueryData: false,
  stackFrameVariables: false,
  frameContextLines: 5,
} satisfies NonNullable<InitOptions["dataCollection"]>;

// Slashes, `?`, `&` and `=` are also matched percent-encoded, because a sign-in
// link carries the invitation path in its `next` parameter.
const URL_QUERY = /((?:https?:\/\/|\/)[^\s"'<>?#]{0,2048})\?[^\s"'<>#]*/gi;
const TOKEN_PATH =
  /((?:accept-invitation|invitation-reminders|unsubscribe|reset-password)(?:\/|%(?:25)*2F))[A-Za-z0-9_.~-]{16,}/gi;
const TOKEN_PARAM = /((?:^|[?&\s]|%(?:25)*3F|%(?:25)*26)[\w-]*token(?:=|%(?:25)*3D))[^&#\s"'<>%]+/gi;

// The breached-password check sends five characters of a password's hash in the path.
const HASH_PREFIX_PATH = /(\/range\/)[0-9A-F]{5}\b/g;

/** Removes query strings and single-use tokens from any text that may hold a URL. */
export function scrubText(text: string): string {
  return text
    .replace(URL_QUERY, "$1")
    .replace(TOKEN_PATH, `$1${FILTERED}`)
    .replace(TOKEN_PARAM, `$1${FILTERED}`)
    .replace(HASH_PREFIX_PATH, `$1${FILTERED}`);
}

/** True when the address itself is a credential (invitation, reset or verification link). */
export function urlCarriesToken(url: string): boolean {
  return url.search(TOKEN_PATH) !== -1 || url.search(TOKEN_PARAM) !== -1;
}

/** File names needed to match source maps, and the SDK's live objects, are left alone. */
const UNTOUCHED_KEYS = new Set(["stacktrace", "debug_meta", "sdkProcessingMetadata"]);
const MAX_DEPTH = 12;

function scrubValue(value: unknown, depth: number): unknown {
  if (typeof value === "string") return scrubText(value);
  if (typeof value !== "object" || value === null || depth >= MAX_DEPTH) return value;
  if (Array.isArray(value)) return value.map((item) => scrubValue(item, depth + 1));
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      UNTOUCHED_KEYS.has(key) ? item : scrubValue(item, depth + 1),
    ]),
  );
}

/** Returns a copy of a Sentry payload with every string passed through `scrubText`. */
export function scrubPayload<T>(payload: T): T {
  return scrubValue(payload, 0) as T;
}

/** Spread into every `Sentry.init`. Breadcrumbs are scrubbed with the event that carries them. */
export const sentryPrivacyOptions = {
  dataCollection: SENTRY_DATA_COLLECTION,
  beforeSend: (event) => scrubPayload(event),
  beforeSendTransaction: (event) => scrubPayload(event),
  // Web-vital spans are sent on their own, outside any transaction.
  beforeSendSpan: (span) => scrubPayload(span),
  beforeSendLog: (log) => scrubPayload(log),
} satisfies Partial<InitOptions>;
