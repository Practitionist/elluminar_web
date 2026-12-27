import { beforeEach, describe, expect, it, vi } from "vitest";

const checkRateLimit = vi.hoisted(() => vi.fn());
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit }));
vi.mock("@/lib/auth/session", () => ({
  getSession: async () => ({ user: { id: "u1", role: "USER", adultConfirmedAt: new Date() } }),
  resolveTenantAccess: async () => ({ ok: true, tenant: { id: "o1" }, membership: null }),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@sentry/nextjs", () => ({ setUser: vi.fn(), captureException: vi.fn() }));

import { z } from "zod";

import { rateLimit, tenantActionClient } from "@/lib/safe-action";

const action = tenantActionClient("billing.edit")
  .use(rateLimit("roster-import", { perOrganization: true }))
  .inputSchema(z.object({ tenantSlug: z.string() }))
  .action(async () => ({ ok: true }));

beforeEach(() => {
  checkRateLimit.mockReset().mockResolvedValue({ ok: true });
});

describe("rateLimit perOrganization", () => {
  it("counts the user and the organization", async () => {
    expect((await action({ tenantSlug: "org" }))?.data).toEqual({ ok: true });
    expect(checkRateLimit.mock.calls).toEqual([
      ["roster-import", "user:u1"],
      ["roster-import", "org:o1"],
    ]);
  });

  it("refuses when only the organization is over its limit", async () => {
    checkRateLimit.mockImplementation(async (_policy: string, id: string) =>
      id.startsWith("org:") ? { ok: false, retryAfterSeconds: 9 } : { ok: true },
    );
    expect((await action({ tenantSlug: "org" }))?.serverError).toContain("wait 9 seconds");
  });
});
