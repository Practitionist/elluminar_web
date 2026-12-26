import { beforeEach, describe, expect, it, vi } from "vitest";

/** The central guards in front of an account that has not confirmed being 18 or older. */

const state = vi.hoisted(() => ({
  user: null as null | { id: string; role: string; adultConfirmedAt: Date | null },
  nextHeader: null as string | null,
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(state.nextHeader ? { "x-next-path": state.nextHeader } : {}),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));
vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: async () => state.user && { user: state.user } } },
}));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => ({ ok: true }) }));
vi.mock("@sentry/nextjs", () => ({ setUser: vi.fn(), captureException: vi.fn() }));

import { requirePlatformRole, requireUser } from "@/lib/auth/session";
import { confirmAgeHref, gateNextPath } from "@/lib/consent/gate";
import { actionClient, authActionClient, unconfirmedActionClient } from "@/lib/safe-action";

const account = (adultConfirmedAt: Date | null) => ({ id: "u1", role: "USER", adultConfirmedAt });

beforeEach(() => {
  state.user = account(null);
  state.nextHeader = null;
});

describe("page guards", () => {
  it("send an unconfirmed account to the gate, keeping the page asked for", async () => {
    await expect(requireUser("/learn/orders")).rejects.toThrow(
      "REDIRECT:/confirm-age?next=%2Flearn%2Forders",
    );
    state.nextHeader = "/org/acme/roster?tab=1";
    await expect(requirePlatformRole("ADMIN")).rejects.toThrow(
      `REDIRECT:/confirm-age?next=${encodeURIComponent("/org/acme/roster?tab=1")}`,
    );
  });

  it("do not follow an outside address", async () => {
    state.nextHeader = "//evil.example";
    await expect(requireUser()).rejects.toThrow("REDIRECT:/confirm-age?next=%2Flearn");
  });

  it("let a confirmed account through", async () => {
    state.user = account(new Date());
    await expect(requireUser("/learn")).resolves.toMatchObject({ user: { id: "u1" } });
  });
});

describe("the gate's destination", () => {
  it.each(["/confirm-age", "/confirm-age?next=%2Fconfirm-age", "/sign-in", "/sign-up"])(
    "never loops back to %s",
    (next) => expect(gateNextPath(next)).toBe("/learn"),
  );

  it.each([undefined, "https://evil.example", "//evil.example", "/\\evil.example"])(
    "falls back from %s",
    (next) => expect(gateNextPath(next)).toBe("/learn"),
  );

  it("keeps an invitation link", () => {
    expect(confirmAgeHref("/accept-invitation/abc")).toBe(
      "/confirm-age?next=%2Faccept-invitation%2Fabc",
    );
  });
});

describe("server actions", () => {
  const open = actionClient.action(async () => "ran");
  const signedIn = authActionClient.action(async () => "ran");
  const gate = unconfirmedActionClient.action(async () => "ran");

  it("are refused to an unconfirmed account, the public ones included", async () => {
    expect((await open())?.serverError).toMatch(/18 or older/);
    expect((await signedIn())?.serverError).toMatch(/18 or older/);
    expect((await gate())?.data).toBe("ran");
  });

  it("still serve visitors and confirmed accounts", async () => {
    state.user = null;
    expect((await open())?.data).toBe("ran");
    expect((await gate())?.serverError).toBe("You must be signed in.");
    state.user = account(new Date());
    expect((await signedIn())?.data).toBe("ran");
  });
});
