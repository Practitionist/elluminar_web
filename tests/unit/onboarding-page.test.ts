import { expect, it, vi } from "vitest";

import OnboardingPage from "@/app/onboarding/page";
import { db } from "@/lib/db";

import { renderPage, textOf } from "../support/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/auth/session", () => ({ requireUser: async () => ({ user: { id: "person" } }) }));
vi.mock("@/actions/enterprise-tenant", () => ({ applyAsOrganization: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { organization: { findMany: vi.fn() } } }));

const page = async (organizations: object[]) => {
  vi.mocked(db.organization.findMany).mockResolvedValueOnce(organizations as never);
  return renderPage(OnboardingPage());
};

it("someone who belongs to a college can still open a studio, and finds the way back", async () => {
  const html = await page([
    { id: "1", slug: "riverside", displayName: "Riverside College", sellStatus: "NONE" },
    { id: "2", slug: "asha", displayName: "Asha's Studio", sellStatus: "SUSPENDED" },
  ]);
  expect(textOf(html)).toContain("Submit application");
  expect(textOf(html)).toContain("You already belong to the organisations below");
  expect(html).toContain('href="/org/riverside"');
  expect(html).toContain('href="/studio/asha"');
});

it("a new person sees only the form", async () => {
  const text = textOf(await page([]));
  expect(text).toContain("Submit application");
  expect(text).not.toContain("You already belong");
});
