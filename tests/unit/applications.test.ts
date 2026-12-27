import { beforeEach, expect, it, vi } from "vitest";

import MentorPage from "@/app/(mentor)/mentor/page";
import { mentorApplication, organizationApplication } from "@/lib/applications";
import { requireOrgTenant, requireStudioTenant } from "@/lib/auth/session";
import { db } from "@/lib/db";

import { renderPage, textOf } from "../support/render";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));
vi.mock("@/lib/auth", () => ({
  auth: {
    api: { getSession: async () => ({ user: { id: "u1", role: "USER", adultConfirmedAt: new Date() } }) },
  },
}));
vi.mock("@/lib/db", () => ({
  db: {
    organization: { findUnique: vi.fn() },
    membership: { findUnique: vi.fn() },
    mentorProfile: { findUnique: vi.fn() },
  },
}));
vi.mock("@/actions/mentor", () => ({ applyAsMentor: vi.fn() }));

const studio = (sellStatus: string, status = "APPROVED") =>
  ({ slug: "asha", status, sellStatus, buyStatus: "NONE" }) as never;
const college = (buyStatus: string, status = "APPROVED") =>
  ({ slug: "riverside", status, sellStatus: "NONE", buyStatus }) as never;

beforeEach(() => vi.clearAllMocks());

it("says where a studio, a company and a mentor stand", () => {
  expect(organizationApplication(studio("PENDING", "APPLIED"))).toMatchObject({
    label: "Under review",
    next: expect.stringContaining("already write courses and projects"),
  });
  expect(organizationApplication(college("PENDING", "APPLIED")).next).toContain("contracts, people and programs");
  expect(organizationApplication(studio("APPROVED"))).toMatchObject({ label: "Approved" });
  expect(organizationApplication(college("APPROVED")).next).toContain("ask for a contract");
  expect(organizationApplication(studio("SUSPENDED", "SUSPENDED"))).toMatchObject({ label: "Not open" });
  expect(organizationApplication(college("APPROVED", "CLOSED"))).toMatchObject({ label: "Not open" });
  expect(
    (["APPLIED", "IN_REVIEW", "ACTIVE", "PAUSED", "SUSPENDED", "EXITED"] as const).map(
      (status) => mentorApplication(status).label,
    ),
  ).toEqual(["Under review", "Under review", "Approved", "Paused", "Not open", "Ended"]);
});

it("gives a refused or suspended mentor the reason, and says that we look at it again", () => {
  expect(mentorApplication("REFUSED", "Too little experience.")).toMatchObject({
    label: "Not approved",
    next: expect.stringMatching(/The reason: Too little experience\. .*look at it again/),
  });
  expect(mentorApplication("SUSPENDED", "Three late reviews.").next).toContain("The reason: Three late reviews.");
});

it("the owner of one that is not open is sent to the page that explains it, a member to their dashboard", async () => {
  const as = (role: string, org: never) => {
    vi.mocked(db.organization.findUnique).mockResolvedValueOnce(org);
    vi.mocked(db.membership.findUnique).mockResolvedValueOnce({ role } as never);
  };
  as("ORG_OWNER", studio("SUSPENDED", "SUSPENDED"));
  await expect(requireStudioTenant("asha")).rejects.toThrow("REDIRECT:/onboarding");
  as("ORG_OWNER", college("SUSPENDED", "SUSPENDED"));
  await expect(requireOrgTenant("riverside")).rejects.toThrow("REDIRECT:/onboarding");
  as("ORG_STUDENT", college("SUSPENDED", "SUSPENDED"));
  await expect(requireOrgTenant("riverside")).rejects.toThrow("REDIRECT:/learn");
});

const mentorPage = async (status: string | null) => {
  vi.mocked(db.mentorProfile.findUnique).mockResolvedValueOnce(status ? ({ status } as never) : null);
  return textOf(await renderPage(MentorPage()));
};

it("the mentor desk does not call a refused application received", async () => {
  expect(await mentorPage(null)).toContain("Apply to mentor");
  expect(await mentorPage("APPLIED")).toContain("Application received Under review");
  const refused = await mentorPage("SUSPENDED");
  expect(refused).toContain("Not open We didn't approve this, or we switched it off.");
  expect(refused).toContain("Contact us");
  expect(refused).not.toContain("Application received");
});
