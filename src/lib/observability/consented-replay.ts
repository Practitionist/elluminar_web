import * as Sentry from "@sentry/nextjs";

import { getCookieConsent, subscribeCookieConsent } from "@/lib/cookie-consent";
import { scrubPayload, urlCarriesToken } from "@/lib/sentry-privacy";

type Replay = ReturnType<typeof Sentry.replayIntegration>;

let replay: Replay | null = null;

/**
 * Session replay follows the cookie choice: nothing is recorded until it is "all", and
 * withdrawing it stops the recording and drops what has not been sent. A choice changed
 * back to "all" takes effect on the next page load.
 *
 * A recording stores the page address, so it never starts on, and stops before, a page
 * whose address is a credential.
 */
function sync() {
  if (getCookieConsent() !== "all") {
    void replay?.stop({ flush: false });
    return;
  }
  if (replay || urlCarriesToken(window.location.href)) return;
  replay = Sentry.replayIntegration({
    maskAllText: true,
    maskAllInputs: true,
    blockAllMedia: true,
    beforeAddRecordingEvent: (event) => scrubPayload(event),
  });
  // Replay events carry the list of visited URLs and do not pass through `beforeSend`.
  Sentry.addEventProcessor((event) =>
    (event.type as string | undefined) === "replay_event" ? scrubPayload(event) : event,
  );
  Sentry.addIntegration(replay);
}

export function initConsentedReplay() {
  sync();
  subscribeCookieConsent(sync);
  // The choice may have been changed in another tab.
  document.addEventListener("visibilitychange", sync);
}

/** Call before each client-side navigation. */
export function stopReplayBeforeTokenPage(href: string) {
  if (replay && urlCarriesToken(href)) void replay.stop({ flush: false });
}
