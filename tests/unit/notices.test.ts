import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createMany: vi.fn(async ({ data }: { data: unknown[] }) => ({ count: data.length })),
  findStaff: vi.fn<(query: unknown) => Promise<Array<{ id: string }>>>(async () => [{ id: "s1" }, { id: "s2" }]),
}));
vi.mock("@/lib/db", () => ({
  db: { notification: { createMany: mocks.createMany }, user: { findMany: mocks.findStaff } },
}));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn() }));

import { noticeKey, notifyOnce } from "@/lib/notices";
import { notifyStaffDaily } from "@/lib/observability/staff-notice";

beforeEach(() => vi.clearAllMocks());

describe("a notice that is sent once", () => {
  it("has a key of its kind, its row, the Indian day and the stage, and none of its words", () => {
    const due = new Date("2027-01-10T00:30:00+05:30");
    expect(noticeKey("project-due", "run", due, "soon")).toBe("project-due:run:2027-01-10:soon");
  });

  it("leaves the check to the database", async () => {
    const notice = { userId: "u", category: "PROJECT" as const, title: "T", dedupeKey: "k" };
    expect(await notifyOnce([notice])).toBe(1);
    expect(mocks.createMany).toHaveBeenCalledWith({ data: [notice], skipDuplicates: true });
    expect(await notifyOnce([])).toBe(0);
    expect(mocks.createMany).toHaveBeenCalledOnce();
  });

  it("goes to staff by kind and day, whatever it says", async () => {
    const now = new Date("2027-01-10T12:00:00Z");
    const say = (title: string) =>
      notifyStaffDaily("late-work", { category: "MENTOR", title, body: "", actionUrl: "/admin" }, now);
    expect(await say("Old words")).toBe(2);
    await say("New words");
    const keys = mocks.createMany.mock.calls.map(([{ data }]) =>
      (data as Array<{ dedupeKey: string }>).map((n) => n.dedupeKey),
    );
    expect(keys).toEqual([Array(2).fill("late-work:2027-01-10"), Array(2).fill("late-work:2027-01-10")]);
    expect(JSON.stringify(mocks.findStaff.mock.calls)).not.toContain("words");
  });
});
