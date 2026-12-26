/**
 * The visitor's cookie choice. Anything optional (session replay, analytics) runs
 * only while `getCookieConsent()` is "all", and stops when it no longer is.
 */

const CONSENT_COOKIE = "cookie_consent";
const CONSENT_MAX_AGE = 60 * 60 * 24 * 180; // 180 days

export type CookieConsentValue = "all" | "essential";

export function getCookieConsent(): CookieConsentValue | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(new RegExp(`(?:^|; )${CONSENT_COOKIE}=(all|essential)`));
  return (match?.[1] as CookieConsentValue) ?? null;
}

let listeners: Array<() => void> = [];

/** Calls `listener` after every choice made on this page. Returns the unsubscribe function. */
export function subscribeCookieConsent(listener: () => void) {
  listeners.push(listener);
  return () => {
    listeners = listeners.filter((l) => l !== listener);
  };
}

export function setCookieConsent(value: CookieConsentValue) {
  document.cookie = `${CONSENT_COOKIE}=${value}; path=/; max-age=${CONSENT_MAX_AGE}; SameSite=Lax`;
  for (const listener of listeners) listener();
}
