import { expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import { menuNumbers, type StaffWork, staffSummary } from "@/lib/staff-work";

const NOW = new Date("2027-01-10T00:00:00Z");
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
const work = (more: Partial<StaffWork>): StaffWork => ({
  key: "refunds",
  label: "Refund requests",
  href: "/admin/refunds",
  count: 0,
  fresh: 0,
  since: null,
  due: null,
  ...more,
});

it("the daily notice to staff says what waits, what is new and what is late, and is none when nothing waits", () => {
  expect(staffSummary([], NOW)).toBeNull();
  expect(staffSummary([work({})], NOW)).toBeNull();
  expect(
    staffSummary(
      [
        work({ count: 3, fresh: 1, since: day(-4) }),
        work({ label: "Complaints", count: 1, since: day(-3), due: day(-1) }),
        work({ label: "Requests", count: 1, since: day(-2), due: day(5) }),
        work({ label: "Payouts", count: 2 }),
        work({ label: "Nothing" }),
      ],
      NOW,
    ),
  ).toEqual({
    title: "Waiting for our team: 7, new: 1",
    body: [
      "Refund requests: 3, new: 1, the oldest from 6 Jan 2027",
      "Complaints: 1, the oldest from 7 Jan 2027, past a deadline",
      "Requests: 1, the oldest from 8 Jan 2027, next deadline 15 Jan 2027",
      "Payouts: 2",
    ].join("\n"),
  });
});

it("the menu adds up what one page is for, and the dashboard everything", () => {
  const numbers = menuNumbers([
    work({ count: 2 }),
    work({ key: "failed-refunds", count: 1 }),
    work({ key: "chats", href: "/admin/chats" }),
  ]);
  expect(Object.fromEntries(numbers)).toEqual({ "/admin/refunds": 3, "/admin": 3 });
});
