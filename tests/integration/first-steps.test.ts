import { describe, expect, it } from "vitest";

import { applyAsOrganization } from "@/actions/enterprise-tenant";
import { applyAsMentor } from "@/actions/mentor";
import { acceptInvitation } from "@/actions/tenant";
import OnboardingPage from "@/app/onboarding/page";
import {
  createOrgInvitation,
  keepInvitationsAfterEmailChange,
  openInvitation,
  waitingInvitationPath,
  waitingInvitations,
} from "@/lib/auth/organizations";
import { db } from "@/lib/db";
import { acceptLinkToken } from "@/lib/enterprise/invitation-links";

import { renderPage, textOf } from "../support/render";
import { createTenant, createUser, type TestUser } from "./support/fixtures";
import { actAs } from "./support/session";

/** What someone finds after signing in: the invitations that wait for them, and their applications. */

async function invite(email: string, role: "ORG_STUDENT" | "ORG_INSTRUCTOR" = "ORG_INSTRUCTOR") {
  const { tenant, owner } = await createTenant();
  const invited = await createOrgInvitation({ organizationId: tenant.id, email, role, inviterId: owner.id });
  if (!invited.ok) throw new Error(invited.reason);
  return { tenant, id: invited.invitationId };
}
const idsFor = async (user: TestUser) => (await waitingInvitations(user.id)).map((i) => i.id);

describe("waiting invitations", () => {
  it("are all those to the person's confirmed address, and only while they can be answered", async () => {
    const asha = await createUser();
    const other = await createUser();
    const first = await invite(asha.email);
    const second = await invite(asha.email, "ORG_STUDENT");
    await invite(other.email);
    // The one that lapses first is at the top.
    expect(await idsFor(asha)).toEqual([first.id, second.id]);

    await db.organization.update({
      where: { id: second.tenant.id },
      data: { status: "SUSPENDED", sellStatus: "SUSPENDED" },
    });
    expect(await idsFor(asha)).toEqual([first.id]);
    await db.invitation.update({ where: { id: first.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await idsFor(asha)).toEqual([]);
  });

  it("are not shown for an address that is not confirmed, or that the person gave up", async () => {
    const asha = await createUser();
    const { id } = await invite(asha.email, "ORG_STUDENT");
    const opened = (await waitingInvitationPath(asha.id, id))!.split("/").at(-1)!;
    await db.user.update({ where: { id: asha.id }, data: { emailVerified: false } });
    expect(await idsFor(asha)).toEqual([]);
    expect(await waitingInvitationPath(asha.id, id)).toBeNull();

    await db.user.update({
      where: { id: asha.id },
      data: { emailVerified: true, email: `new-${asha.email}` },
    });
    await keepInvitationsAfterEmailChange(asha.id, asha.email);
    expect(await idsFor(asha)).toEqual([]);

    // The page they opened before the change ends with it, also in a session that still knows the old address.
    const open = (token: string) => openInvitation({ token, userId: asha.id, userEmail: asha.email });
    expect(await open(opened)).toEqual({ ok: false, reason: "wrong-recipient" });
    // The link in the invited mailbox goes on working for them.
    const emailed = acceptLinkToken(await db.invitation.findUniqueOrThrow({ where: { id } }));
    const moved = { token: emailed, userId: asha.id, userEmail: `new-${asha.email}` };
    expect(await openInvitation(moved)).toMatchObject({ ok: true });
  });

  it("leave out an organization the person is already in", async () => {
    const asha = await createUser();
    const { tenant } = await invite(asha.email);
    await db.membership.create({ data: { organizationId: tenant.id, userId: asha.id, role: "ORG_STUDENT" } });
    expect(await idsFor(asha)).toEqual([]);
  });

  it("open for their owner alone, and can then be accepted", async () => {
    const asha = await createUser();
    const other = await createUser();
    const { tenant, id } = await invite(asha.email);
    expect(await waitingInvitationPath(other.id, id)).toBeNull();
    expect(await waitingInvitationPath(asha.id, "not-an-id")).toBeNull();

    const path = await waitingInvitationPath(asha.id, id);
    const token = /^\/accept-invitation\/(.+)$/.exec(path ?? "")?.[1] ?? "";
    actAs(other);
    expect((await acceptInvitation({ token }))?.serverError).toContain("different email address");
    actAs(asha);
    expect((await acceptInvitation({ token }))?.data).toMatchObject({ ok: true, destination: "/studio" });
    expect(await db.membership.count({ where: { organizationId: tenant.id, userId: asha.id } })).toBe(1);
    expect(await idsFor(asha)).toEqual([]);
  });
});

it("a college's student applies with a studio and as a mentor, and sees where both stand", async () => {
  const { tenant } = await createTenant({ type: "COLLEGE" });
  const asha = await createUser();
  await db.membership.create({ data: { organizationId: tenant.id, userId: asha.id, role: "ORG_STUDENT" } });
  actAs(asha);
  const applied = await applyAsOrganization({ name: "Asha Teaches", slug: "asha-teaches", type: "STUDIO" });
  expect(applied?.data).toEqual({ home: "/studio/asha-teaches" });
  const mentor = await applyAsMentor({
    headline: "Backend engineer who reviews code",
    bio: "I have reviewed code for many years and like to explain why.",
    expertiseTags: ["postgres"],
  });
  expect(mentor?.data).toEqual({ ok: true });

  const text = textOf(await renderPage(OnboardingPage()));
  expect(text).toContain("Asha Teaches Under review");
  expect(text).toContain("Mentor Under review");
  expect(text).toContain(tenant.displayName);
});
