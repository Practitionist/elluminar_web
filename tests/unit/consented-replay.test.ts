import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sentry = vi.hoisted(() => {
  const stop = vi.fn(async () => undefined);
  return {
    stop,
    replayIntegration: vi.fn((options: Record<string, unknown>) => ({ name: "Replay", options, stop })),
    addIntegration: vi.fn(),
    addEventProcessor: vi.fn(),
  };
});
vi.mock("@sentry/nextjs", () => sentry);

/** A fresh page load: new module state, an address and a cookie jar. */
async function load(cookie: string, href = "https://x.test/learn") {
  vi.resetModules();
  const doc = Object.assign(new EventTarget(), { cookie });
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", { location: { href } });
  const replay = await import("@/lib/observability/consented-replay");
  const consent = await import("@/lib/cookie-consent");
  replay.initConsentedReplay();
  return { ...replay, ...consent, doc };
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllGlobals());

describe("session replay consent", () => {
  it.each(["", "cookie_consent=essential", "other=all"])("records nothing with %j", async (cookie) => {
    await load(cookie);
    expect(sentry.replayIntegration).not.toHaveBeenCalled();
    expect(sentry.addIntegration).not.toHaveBeenCalled();
  });

  it("starts masked when the choice is already 'all'", async () => {
    await load("a=1; cookie_consent=all");
    expect(sentry.addIntegration).toHaveBeenCalledTimes(1);
    expect(sentry.replayIntegration).toHaveBeenCalledWith(
      expect.objectContaining({ maskAllText: true, maskAllInputs: true, blockAllMedia: true }),
    );
  });

  it("starts when the visitor accepts, and stops unsent data when they withdraw", async () => {
    const page = await load("");
    page.setCookieConsent("all");
    expect(sentry.addIntegration).toHaveBeenCalledTimes(1);

    page.setCookieConsent("essential");
    expect(sentry.stop).toHaveBeenCalledWith({ flush: false });
  });

  it("stops when the choice was withdrawn in another tab", async () => {
    const page = await load("cookie_consent=all");
    page.doc.cookie = "cookie_consent=essential";
    page.doc.dispatchEvent(new Event("visibilitychange"));
    expect(sentry.stop).toHaveBeenCalledTimes(1);
  });

  it("never records a page whose address is a credential", async () => {
    const invite = `https://x.test/accept-invitation/${"k".repeat(43)}`;
    await load("cookie_consent=all", invite);
    expect(sentry.addIntegration).not.toHaveBeenCalled();

    const page = await load("cookie_consent=all");
    page.stopReplayBeforeTokenPage("/learn/orders");
    expect(sentry.stop).not.toHaveBeenCalled();
    page.stopReplayBeforeTokenPage(invite);
    expect(sentry.stop).toHaveBeenCalledTimes(1);
  });
});
