import { beforeEach, expect, it, vi } from "vitest";

import AcceptInvitationPage from "@/app/(auth)/accept-invitation/[id]/page";
import { GET } from "@/app/(auth)/invitations/[id]/route";
import InvitationsPage from "@/app/(auth)/invitations/page";
import { WaitingInvitationsPrompt } from "@/components/learning/waiting-invitations-prompt";
import { waitingInvitationPath, waitingInvitations } from "@/lib/auth/organizations";
import { getSession } from "@/lib/auth/session";

import { renderPage, textOf } from "../support/render";

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));
vi.mock("@/lib/auth/session", () => ({ getSession: vi.fn() }));
vi.mock("@/lib/auth/organizations", () => ({
  waitingInvitations: vi.fn(),
  waitingInvitationPath: vi.fn(),
  openInvitation: vi.fn(),
}));

const COURSE = "/courses/demo-academy/system-design";
const BACK = `next=${encodeURIComponent(COURSE)}`;
const INVITATIONS = [
  { id: "one", role: "ORG_STUDENT", organization: { displayName: "Riverside College" } },
  { id: "two", role: "ORG_INSTRUCTOR", organization: { displayName: "Asha's Studio" } },
].map((i) => ({ ...i, expiresAt: new Date("2027-01-12T10:00:00Z") }));

const signedIn = (adultConfirmedAt: Date | null = new Date()) =>
  vi.mocked(getSession).mockResolvedValue({
    user: { id: "person", email: "asha@example.test", adultConfirmedAt },
  } as never);
const waiting = (list: object[]) => vi.mocked(waitingInvitations).mockResolvedValue(list as never);
const page = (next?: string | string[]) =>
  InvitationsPage({ searchParams: Promise.resolve({ next }) }).then(renderPage);

beforeEach(() => {
  signedIn();
  waiting(INVITATIONS);
});

it("shows every waiting invitation, and can be put off", async () => {
  const html = await page(COURSE);
  const text = textOf(html);
  expect(text).toContain("Riverside College Join as member · open until 12 Jan 2027");
  expect(text).toContain("Asha's Studio Join as instructor");
  expect(html).toContain(`href="/invitations/one?${BACK}"`);
  expect(html).toContain(`href="/invitations/two?${BACK}"`);
  expect(html).toMatch(new RegExp(`<a[^>]*href="${COURSE}"[^>]*>Decide later`));
  // A screen recording keeps addresses, so the secret one is not on this page.
  expect(html).not.toContain("accept-invitation");
});

it("someone with nothing waiting goes straight on, whether or not they confirmed being 18", async () => {
  waiting([]);
  signedIn(null);
  await expect(page(COURSE)).rejects.toThrow(`REDIRECT:${COURSE}`);
  await expect(page()).rejects.toThrow("REDIRECT:/learn");
});

it.each(["https://evil.example", "//evil.example", "/\\evil.example", "/invitations", ["/a", "/b"]])(
  "does not go on to %j",
  async (next) => {
    expect(await page(next)).toMatch(/<a[^>]*href="\/learn"[^>]*>Decide later/);
    waiting([]);
    await expect(page(next)).rejects.toThrow(/^REDIRECT:\/learn$/);
  },
);

it("asks for the sign-in and the 18+ question first, and comes back", async () => {
  const here = encodeURIComponent(`/invitations?${BACK}`);
  signedIn(null);
  await expect(page(COURSE)).rejects.toThrow(`REDIRECT:/confirm-age?next=${here}`);
  vi.mocked(getSession).mockResolvedValue(null);
  await expect(page(COURSE)).rejects.toThrow(`REDIRECT:/sign-in?next=${here}`);
});

it("opens one through its signed address, and nothing for an invitation that is not theirs", async () => {
  const open = (next: string) =>
    GET(new Request(`http://localhost:3000/invitations/one?next=${encodeURIComponent(next)}`), {
      params: Promise.resolve({ id: "one" }),
    });
  vi.mocked(waitingInvitationPath).mockResolvedValueOnce("/accept-invitation/signed");
  await expect(open(COURSE)).rejects.toThrow(`REDIRECT:/accept-invitation/signed?${BACK}`);
  expect(waitingInvitationPath).toHaveBeenCalledWith("person", "one");

  vi.mocked(waitingInvitationPath).mockResolvedValue(null);
  await expect(open(COURSE)).rejects.toThrow(`REDIRECT:/invitations?${BACK}`);
  await expect(open("//evil.example")).rejects.toThrow(/^REDIRECT:\/invitations\?next=%2Flearn$/);
});

it("stays on the dashboard until it is answered", async () => {
  const html = await renderPage(WaitingInvitationsPrompt({ userId: "person" }));
  expect(textOf(html)).toContain("Riverside College and Asha's Studio invited you.");
  expect(html).toContain('href="/invitations"');
  waiting([]);
  expect(await renderPage(WaitingInvitationsPrompt({ userId: "person" }))).toBe("");
});

it("an invitation keeps the page the person was on their way to when their session has ended", async () => {
  vi.mocked(getSession).mockResolvedValue(null);
  const open = (next?: string) =>
    AcceptInvitationPage({ params: Promise.resolve({ id: "secret" }), searchParams: Promise.resolve({ next }) });
  await expect(open(COURSE)).rejects.toThrow(
    `REDIRECT:/sign-in?next=${encodeURIComponent(`/accept-invitation/secret?${BACK}`)}`,
  );
  await expect(open()).rejects.toThrow(`REDIRECT:/sign-in?next=${encodeURIComponent("/accept-invitation/secret")}`);
});
