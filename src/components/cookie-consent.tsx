"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import {
  type CookieConsentValue,
  getCookieConsent,
  setCookieConsent,
  subscribeCookieConsent,
} from "@/lib/cookie-consent";

// Re-open requests (e.g. the footer "Cookie settings" control) — lets users
// review or withdraw a previously stored choice (DPDP).
let reopenListeners: Array<() => void> = [];

export function openCookieSettings() {
  for (const listener of reopenListeners) listener();
}

/**
 * DPDP/cookie consent banner. Strictly-necessary cookies (session, cart) need no
 * consent; session replay and any analytics run only while
 * getCookieConsent() === "all" (src/lib/cookie-consent.ts).
 */
export function CookieConsent() {
  // Server snapshot pretends consent exists so the banner never flashes during
  // SSR/hydration; the client snapshot takes over after mount.
  const consent = useSyncExternalStore(
    subscribeCookieConsent,
    getCookieConsent,
    () => "essential" as const,
  );
  const [reopen, setReopen] = useState(false);
  useEffect(
    () => {
      reopenListeners.push(() => setReopen(true));
      return () => {
        reopenListeners = [];
      };
    },
    [],
  );

  if (consent !== null && !reopen) return null;

  const choose = (value: CookieConsentValue) => {
    setCookieConsent(value);
    setReopen(false);
  };

  return (
    <div
      role="dialog"
      aria-label="Cookie consent"
      className="bg-background/95 fixed inset-x-0 bottom-0 z-50 border-t shadow-lg backdrop-blur supports-[backdrop-filter]:bg-background/80 print:hidden"
    >
      <div className="container flex flex-col gap-3 px-4 py-4 md:flex-row md:items-center md:justify-between md:px-6">
        <p className="text-muted-foreground text-sm">
          We use essential cookies to run the site (sign-in, cart). If you accept
          all, we also record how pages behave in your browser, with text and
          typing hidden, so that we can fix faults. See our{" "}
          <Link href="/privacy" className="underline underline-offset-4">
            Privacy Policy
          </Link>
          .
        </p>
        <div className="flex shrink-0 gap-2">
          <Button
            variant="outline"
            size="sm"
            className="rounded-full"
            onClick={() => choose("essential")}
          >
            Essential only
          </Button>
          {/* The same look as the other choice: neither is pushed (dark-pattern guidelines, item 6). */}
          <Button
            variant="outline"
            size="sm"
            className="rounded-full"
            onClick={() => choose("all")}
          >
            Accept all
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Footer control that reopens the consent banner so users can change/withdraw consent. */
export function CookieSettingsLink() {
  return (
    <button
      type="button"
      onClick={openCookieSettings}
      className="cursor-pointer transition-colors hover:text-white"
    >
      Cookie settings
    </button>
  );
}
