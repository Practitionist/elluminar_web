import { expect, it, vi } from "vitest";

import LearnOrgPage from "@/app/(learn)/learn/org/page";
import { db } from "@/lib/db";

import { renderPage, textOf } from "../support/render";

/** Accepting a college's invitation leads to this page, whatever kind of licence the college has. */

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/auth/session", () => ({ requireUser: async () => ({ user: { id: "student" } }) }));
vi.mock("@/lib/enterprise/roster", () => ({ takeUpWaitingSeats: async () => undefined }));
vi.mock("@/lib/db", () => ({
  db: {
    membership: { findMany: vi.fn() },
    course: { findMany: async () => [] },
    project: { findMany: async () => [] },
  },
}));

const page = async (seats: number) => {
  vi.mocked(db.membership.findMany).mockResolvedValueOnce([
    {
      organization: {
        displayName: "Riverside College",
        orgLicenses: [
          { id: "licence", kind: "PROGRAM", program: { title: "Backend Foundations" }, seatsAssigned: Array(seats).fill({}) },
        ],
      },
    },
  ] as never);
  return renderPage(LearnOrgPage());
};

it("a programme licence names the programme and leads to it", async () => {
  const html = await page(1);
  expect(textOf(html)).toContain("Riverside College — Backend Foundations your seat is active");
  expect(html).toContain('href="/learn/programs"');
});

it("without a seat it says whom to ask", async () => {
  const html = await page(0);
  expect(textOf(html)).toContain("Ask your admin for a seat");
  expect(html).not.toContain('href="/learn/programs"');
});
