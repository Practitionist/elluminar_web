import { expect, it, vi } from "vitest";

import OnboardingPage from "@/app/onboarding/page";
import { db } from "@/lib/db";

import { renderPage, textOf } from "../support/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/auth/session", () => ({ requireUser: async () => ({ user: { id: "person" } }) }));
vi.mock("@/actions/enterprise-tenant", () => ({ applyAsOrganization: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: { organization: { findMany: vi.fn() }, mentorProfile: { findUnique: vi.fn() } },
}));

const page = async (organizations: object[], mentor: string | null = null) => {
  vi.mocked(db.organization.findMany).mockResolvedValueOnce(organizations as never);
  vi.mocked(db.mentorProfile.findUnique).mockResolvedValueOnce(mentor ? ({ status: mentor } as never) : null);
  return renderPage(OnboardingPage());
};
const member = (role: string) => ({ memberships: [{ role }], decisions: [] as Array<{ reason: string | null }> });
const COLLEGE = {
  id: "1",
  slug: "riverside",
  displayName: "Riverside College",
  status: "APPROVED",
  sellStatus: "NONE",
  buyStatus: "APPROVED",
  ...member("ORG_STUDENT"),
};
const studio = (sellStatus: string, status: string) => ({
  id: "2",
  slug: "asha",
  displayName: "Asha's Studio",
  status,
  sellStatus,
  buyStatus: "NONE",
  ...member("ORG_OWNER"),
});

it("someone who belongs to a college can open a studio or mentor, and finds the way back", async () => {
  const html = await page([COLLEGE]);
  const text = textOf(html);
  expect(text).toContain("Submit application");
  expect(text).toContain("You already belong to the organisations below");
  expect(text).not.toContain("Your applications");
  expect(html).toContain('href="/org/riverside"');
  expect(html).toContain('href="/mentor"');
});

it("shows where their own applications stand, and still takes another one", async () => {
  const html = await page([COLLEGE, studio("PENDING", "APPLIED")], "APPLIED");
  const text = textOf(html);
  expect(text).toContain("Asha's Studio Under review");
  expect(text).toContain("Mentor Under review");
  expect(html).toContain('href="/studio/asha"');
  expect(text).not.toContain("Apply as a mentor");
  expect(text).toContain("Submit application");
});

it("one that is not open says so, and leads to us instead of nowhere", async () => {
  const html = await page([studio("SUSPENDED", "SUSPENDED")]);
  expect(textOf(html)).toContain("Asha's Studio Not open");
  expect(html).not.toContain('href="/studio/asha"');
  expect(html).toContain('href="/contact"');
  const refused = await page([
    { ...studio("SUSPENDED", "SUSPENDED"), decisions: [{ reason: "The page has no contact address." }] },
  ]);
  expect(textOf(refused)).toContain("Why: The page has no contact address.");
});

it("a new person sees only the form", async () => {
  const text = textOf(await page([]));
  expect(text).toContain("Submit application");
  expect(text).not.toContain("You already belong");
  expect(text).not.toContain("Your applications");
});
