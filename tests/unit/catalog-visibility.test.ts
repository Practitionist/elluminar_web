import { beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({
  current: null as null | { user: { id: string; role: string } },
}));
const count = vi.hoisted(() => ({
  membership: vi.fn(async () => 0),
  enrollment: vi.fn(async () => 0),
  projectRun: vi.fn(async () => 0),
}));
vi.mock("@/lib/auth/session", () => ({ getSession: async () => session.current }));
vi.mock("@/lib/safe-action", () => ({ ActionError: class extends Error {} }));
vi.mock("@/lib/db", () => ({
  db: {
    membership: { count: count.membership },
    enrollment: { count: count.enrollment },
    projectRun: { count: count.projectRun },
  },
}));

import { canOpenItem } from "@/lib/catalog-visibility";

const item = (
  visibility: "MARKETPLACE" | "STUDIO_PAGE_ONLY" | "PRIVATE",
  status: "APPROVED" | "APPLIED" | "SUSPENDED" = "APPROVED",
  sellStatus: "APPROVED" | "PENDING" | "SUSPENDED" | "NONE" = "APPROVED",
) => ({ id: "item", organizationId: "org", visibility, organization: { status, sellStatus } });

beforeEach(() => {
  session.current = null;
  for (const fn of Object.values(count)) fn.mockReset().mockResolvedValue(0);
});

describe("canOpenItem", () => {
  it("anyone opens a public item of an approved seller, without a session lookup", async () => {
    expect(await canOpenItem("COURSE", item("MARKETPLACE"))).toBe(true);
    expect(await canOpenItem("PROJECT", item("STUDIO_PAGE_ONLY"))).toBe(true);
    expect(count.membership).not.toHaveBeenCalled();
  });

  it.each([
    item("PRIVATE"),
    item("MARKETPLACE", "SUSPENDED"),
    item("MARKETPLACE", "APPLIED"),
    item("MARKETPLACE", "APPROVED", "SUSPENDED"),
    item("MARKETPLACE", "APPROVED", "PENDING"),
    item("MARKETPLACE", "APPROVED", "NONE"),
  ])("a signed-out visitor or a stranger does not open $visibility / $organization", async (i) => {
    expect(await canOpenItem("COURSE", i)).toBe(false);
    session.current = { user: { id: "u", role: "USER" } };
    expect(await canOpenItem("COURSE", i)).toBe(false);
    expect(await canOpenItem("PROJECT", i)).toBe(false);
  });

  it("a member, a holder and platform staff do", async () => {
    session.current = { user: { id: "u", role: "USER" } };
    count.membership.mockResolvedValue(1);
    expect(await canOpenItem("COURSE", item("PRIVATE"))).toBe(true);
    count.membership.mockResolvedValue(0);
    count.enrollment.mockResolvedValue(1);
    expect(await canOpenItem("COURSE", item("PRIVATE", "SUSPENDED"))).toBe(true);
    expect(await canOpenItem("PROJECT", item("PRIVATE"))).toBe(false); // a course is not a project
    count.projectRun.mockResolvedValue(1);
    expect(await canOpenItem("PROJECT", item("PRIVATE"))).toBe(true);
    session.current = { user: { id: "admin", role: "ADMIN" } };
    expect(await canOpenItem("COURSE", item("PRIVATE"))).toBe(true);
  });
});
