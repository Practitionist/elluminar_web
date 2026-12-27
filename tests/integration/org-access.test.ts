import { describe, expect, it, vi } from "vitest";

import { gradeAssignmentSubmission } from "@/actions/learning";
import { activateLicense, createLicense, recordLicensePayment } from "@/actions/license";
import {
  cancelInvitation,
  changeMemberRole,
  removeMember,
  resendInvitation,
} from "@/actions/members";
import {
  addProgramItem,
  removeProgramItem,
  setProgramStatus,
  upsertProgram,
} from "@/actions/program";
import { adminCreateEnterpriseTenant } from "@/actions/enterprise-tenant";
import { importRoster, revokeSeat, transferSeat } from "@/actions/roster";
import { acceptInvitation, inviteMember, reviewTenant } from "@/actions/tenant";
import { getCourseCatalog } from "@/lib/catalog";
import { ORGANIZATION_NOTICE_KEY } from "@/lib/consent/organization-notice";
import { INVITATIONS_PER_DAY } from "@/lib/auth/organizations";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { generateReport } from "@/lib/enterprise/reports";
import { activateSeatsForUser, takeUpWaitingSeats } from "@/lib/enterprise/roster";

import {
  createCourse,
  createTenant,
  platformShop,
  createUser,
  enrol,
  proformaFor,
  type TestUser,
} from "./support/fixtures";
import { actAs } from "./support/session";

/** Organizations: approval, consent before a seat, frozen programmes, team management, reports. */

const DAY = 86_400_000;
const PILOT = "Agreed pilot, invoice to follow.";

async function enterprise(status: "APPROVED" | "APPLIED" = "APPROVED") {
  const { tenant, owner } = await createTenant({ type: "COMPANY", status });
  const staff = await createUser({ role: "admin" });
  return { tenant, owner, staff, slug: tenant.slug };
}

const licence = (organizationId: string, data: Record<string, unknown> = {}) =>
  db.license.create({
    data: {
      organizationId,
      kind: "CATALOG",
      scopeAll: true,
      seats: 5,
      startsAt: new Date(Date.now() - DAY),
      endsAt: new Date(Date.now() + 30 * DAY),
      status: "ACTIVE",
      activatedAt: new Date(),
      ...data,
    },
  });

const membership = (organizationId: string, userId: string) =>
  db.membership.findUnique({ where: { organizationId_userId: { organizationId, userId } } });

const seatOf = (licenseId: string, email: string) =>
  db.licenseSeat.findFirst({ where: { licenseId, inviteEmail: email } });

/** The token from the last invitation mailed to this address. */
function mailedToken(email: string): string {
  const call = vi.mocked(sendEmail).mock.calls.findLast(([m]) => m.to === email);
  const token = /accept-invitation\/(\S+)/.exec(call?.[0].text ?? "")?.[1];
  if (!token) throw new Error(`no invitation was mailed to ${email}`);
  return token;
}

const audits = (action: string) => db.auditLog.count({ where: { action } });

async function programme(organizationId: string) {
  const program = await db.program.create({
    data: { organizationId, title: "Programme", slug: "programme" },
  });
  const seller = await platformShop();
  const first = await createCourse(seller.id);
  const extra = await createCourse(seller.id);
  const item = await db.programItem.create({
    data: {
      organizationId,
      programId: program.id,
      position: 0,
      productType: "COURSE",
      productId: first.course.id,
    },
  });
  return { program, item, first: first.course, extra: extra.course };
}

describe("an organization that is not approved", () => {
  it("cannot create licences or programmes, import rosters or invite people", async () => {
    const { tenant, owner, slug } = await enterprise("APPLIED");
    const l = await licence(tenant.id);
    actAs(owner);
    const refused: Array<{ serverError?: string } | undefined> = [
      await createLicense({
        tenantSlug: slug,
        kind: "CATALOG",
        seats: 5,
        startsAt: new Date(),
        endsAt: new Date(Date.now() + DAY),
        catalogCourseIds: [],
      }),
      await importRoster({ tenantSlug: slug, licenseId: l.id, csv: "a@example.test", allAdults: true }),
      await upsertProgram({ tenantSlug: slug, title: "Programme", slug: "programme" }),
    ];
    const creator = await createTenant({ status: "APPLIED" });
    actAs(creator.owner);
    refused.push(
      await inviteMember({
        tenantSlug: creator.tenant.slug,
        email: "a@example.test",
        role: "ORG_INSTRUCTOR",
      }),
    );
    for (const r of refused) {
      expect(r?.serverError).toBe("This needs your organisation to be approved first.");
    }
    expect(await db.invitation.count()).toBe(0);
    expect(await db.licenseSeat.count()).toBe(0);
  });

  it("cannot have its licence activated, not even by staff", async () => {
    const { tenant, staff } = await enterprise();
    const l = await licence(tenant.id, { status: "DRAFT" });
    // Everything else that an early start needs is there.
    await proformaFor(l.id);
    await db.organization.update({ where: { id: tenant.id }, data: { status: "APPLIED" } });
    actAs(staff);
    expect((await activateLicense({ licenseId: l.id, reason: PILOT }))?.serverError).toContain(
      "isn't approved",
    );
    const paid = await recordLicensePayment({ licenseId: l.id, amountRupees: 10, reference: "R1" });
    expect(paid?.serverError).toContain("Approve the organisation first");
    expect((await db.license.findUniqueOrThrow({ where: { id: l.id } })).status).toBe("DRAFT");
    expect(await db.payment.count()).toBe(0);
  });

  it("disappears from the catalogue once suspended", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const has = async () =>
      (await getCourseCatalog({})).some((c) => c.card.href.endsWith(`/${course.slug}`));
    expect(await has()).toBe(true);
    actAs(await createUser({ role: "admin" }));
    expect(
      (await reviewTenant({ tenantId: tenant.id, side: "sell", decision: "SUSPENDED", reason: "The studio copied a course." }))?.serverError,
    ).toBeUndefined();
    expect(await has()).toBe(false);
  });
});

describe("a seat needs the person's consent", () => {
  it("importing an existing user reserves a seat; accepting activates it", async () => {
    const { tenant, owner, slug } = await enterprise();
    const l = await licence(tenant.id);
    const person = await createUser();
    actAs(owner);

    const result = await importRoster({
      tenantSlug: slug,
      licenseId: l.id,
      csv: `${person.email}\nnobody@example.test`,
      allAdults: true,
    });
    // Both count the same: the answer does not say which address has an account.
    expect(result?.data).toMatchObject({ invited: 2, alreadySeated: 0, rejected: [] });
    expect(await seatOf(l.id, person.email)).toMatchObject({ status: "INVITED", userId: null });
    expect(await membership(tenant.id, person.id)).toBeNull();

    // Signing in or opening /learn is not consent.
    await takeUpWaitingSeats(person);
    expect(await seatOf(l.id, person.email)).toMatchObject({ status: "INVITED", userId: null });

    await vi.waitFor(() => mailedToken(person.email));
    actAs(person);
    const accepted = await acceptInvitation({
      token: mailedToken(person.email),
      notice: ORGANIZATION_NOTICE_KEY,
    });
    expect(accepted?.data).toEqual({ ok: true, destination: "/learn/org" });
    expect(await seatOf(l.id, person.email)).toMatchObject({
      status: "ACTIVATED",
      userId: person.id,
    });
    expect(await activateSeatsForUser(person.id, person.email)).toBe(0); // idempotent
  });

  it("someone who accepted before the licence was active is seated by the payment", async () => {
    const { tenant, staff } = await enterprise();
    const l = await licence(tenant.id, { status: "DRAFT", confirmedValueMinor: 1_000n });
    await db.organization.update({ where: { id: tenant.id }, data: { stateCode: "27" } });
    const person = await createUser();
    await db.membership.create({
      data: { organizationId: tenant.id, userId: person.id, role: "ORG_STUDENT" },
    });
    await db.licenseSeat.create({
      data: { organizationId: tenant.id, licenseId: l.id, inviteEmail: person.email },
    });
    expect(await activateSeatsForUser(person.id, person.email)).toBe(0);

    actAs(staff);
    await recordLicensePayment({ licenseId: l.id, amountRupees: 10, reference: "R2" });
    expect(await seatOf(l.id, person.email)).toMatchObject({ status: "ACTIVATED" });
    expect(await audits("license.payment.recorded")).toBe(1);
  });

  it("a revoked holder who is invited again has to accept again", async () => {
    const { tenant, owner, slug } = await enterprise();
    const l = await licence(tenant.id);
    const person = await createUser();
    await db.membership.create({
      data: { organizationId: tenant.id, userId: person.id, role: "ORG_STUDENT" },
    });
    actAs(owner);
    await importRoster({ tenantSlug: slug, licenseId: l.id, csv: person.email, allAdults: true });
    const seat = await seatOf(l.id, person.email);
    expect(seat).toMatchObject({ status: "ACTIVATED" }); // already a member
    await revokeSeat({ tenantSlug: slug, seatId: seat!.id });
    expect(await membership(tenant.id, person.id)).toMatchObject({ status: "REMOVED" });

    await importRoster({ tenantSlug: slug, licenseId: l.id, csv: person.email, allAdults: true });
    await takeUpWaitingSeats(person);
    expect(await seatOf(l.id, person.email)).toMatchObject({ id: seat!.id, status: "INVITED" });

    actAs(person);
    await acceptInvitation({
      token: mailedToken(person.email),
      notice: ORGANIZATION_NOTICE_KEY,
    });
    expect(await seatOf(l.id, person.email)).toMatchObject({ id: seat!.id, status: "ACTIVATED" });
  });

  it("revoking a seat that was never taken up cancels its invitation", async () => {
    const { tenant, owner, slug } = await enterprise();
    const l = await licence(tenant.id);
    actAs(owner);
    await importRoster({ tenantSlug: slug, licenseId: l.id, csv: "wait@example.test", allAdults: true });
    const seat = await seatOf(l.id, "wait@example.test");
    await revokeSeat({ tenantSlug: slug, seatId: seat!.id });
    expect((await db.invitation.findFirstOrThrow()).status).toBe("CANCELLED");
    expect(await audits("seat.revoked")).toBe(1);
  });
});

describe("transferring a seat", () => {
  it("needs the confirmation that the new holder is an adult, and records it", async () => {
    const { tenant, owner, slug } = await enterprise();
    const l = await licence(tenant.id);
    actAs(owner);
    await importRoster({ tenantSlug: slug, licenseId: l.id, csv: "a@example.test", allAdults: true });
    const seatId = (await seatOf(l.id, "a@example.test"))!.id;
    const input = { tenantSlug: slug, seatId, newEmail: "b@example.test" };

    // @ts-expect-error a caller that leaves the confirmation out
    expect((await transferSeat(input))?.validationErrors?.isAdult).toBeTruthy();
    expect(await seatOf(l.id, "b@example.test")).toBeNull();

    expect((await transferSeat({ ...input, isAdult: true }))?.serverError).toBeUndefined();
    expect(await seatOf(l.id, "b@example.test")).toMatchObject({ status: "INVITED" });
    const audit = await db.auditLog.findFirstOrThrow({
      where: { action: "seat.transferred" },
      include: { changes: true },
    });
    expect(audit.changes).toContainEqual(
      expect.objectContaining({ field: "newHolderIs18OrOlder", after: "true" }),
    );
  });
});

describe("the permanent audit log", () => {
  it("does not hold the address of a new customer's first admin", async () => {
    actAs(await createUser({ role: "admin" }));
    const created = await adminCreateEnterpriseTenant({
      name: "Acme Learning",
      slug: "acme-learning",
      type: "COMPANY",
      primaryAdminEmail: "first.admin@example.test",
    });
    expect(created?.serverError).toBeUndefined();
    expect(await db.invitation.count({ where: { email: "first.admin@example.test" } })).toBe(1);
    const changes = await db.auditLogChange.findMany();
    expect(changes.map((c) => c.field)).toEqual(["type"]);
  });
});

describe("roster limits", () => {
  it("refuses a draft licence, too many rows, and more than the seats bought", async () => {
    const { tenant, owner, slug } = await enterprise();
    const draft = await licence(tenant.id, { status: "DRAFT" });
    const small = await licence(tenant.id, { seats: 1 });
    actAs(owner);
    const rows = (n: number) =>
      Array.from({ length: n }, (_, i) => `p${i}@example.test`).join("\n");

    const onDraft = await importRoster({ tenantSlug: slug, licenseId: draft.id, csv: rows(1), allAdults: true });
    expect(onDraft?.serverError).toContain("isn't active yet");
    const tooMany = await importRoster({ tenantSlug: slug, licenseId: small.id, csv: rows(201), allAdults: true });
    expect(tooMany?.serverError).toContain("at most 200 people");
    const over = await importRoster({ tenantSlug: slug, licenseId: small.id, csv: rows(2), allAdults: true });
    expect(over?.data).toMatchObject({
      invited: 1,
      rejected: [{ email: "p1@example.test", reason: "Seat capacity reached" }],
    });
  });

  it("stops at the daily invitation cap without Redis", async () => {
    const { tenant, owner, slug } = await enterprise();
    const l = await licence(tenant.id);
    await db.invitation.createMany({
      data: Array.from({ length: INVITATIONS_PER_DAY }, (_, i) => ({
        organizationId: tenant.id,
        email: `old-${i}@example.test`,
        tokenHash: `hash-${i}`,
        status: "CANCELLED" as const, // cancelling does not give the allowance back
        expiresAt: new Date(Date.now() + DAY),
        inviterId: owner.id,
      })),
    });
    actAs(owner);
    const result = await importRoster({ tenantSlug: slug, licenseId: l.id, csv: "a@example.test", allAdults: true });
    expect(result?.serverError).toContain("in 24 hours");
    expect(await db.licenseSeat.count()).toBe(0);
  });
});

describe("resending an invitation", () => {
  it("counts toward the daily cap", async () => {
    const { tenant, owner, slug } = await enterprise();
    const invitation = await db.invitation.create({
      data: {
        organizationId: tenant.id,
        email: "wait@example.test",
        tokenHash: "hash",
        expiresAt: new Date(Date.now() + DAY),
        inviterId: owner.id,
      },
    });
    const resends = (n: number) =>
      db.auditLog.createMany({
        data: Array.from({ length: n }, () => ({
          organizationId: tenant.id,
          actorId: owner.id,
          action: "invitation.resent",
          entityType: "Invitation",
          entityId: invitation.id,
        })),
      });
    const coolDown = () =>
      db.$executeRaw`UPDATE invitations SET updated_at = now() - interval '1 day'`;
    actAs(owner);
    const input = { tenantSlug: slug, invitationId: invitation.id };

    // The invitation itself is one, so this leaves room for exactly one more email.
    await resends(INVITATIONS_PER_DAY - 2);
    await coolDown();
    expect((await resendInvitation(input))?.serverError).toBeUndefined();
    await coolDown();
    expect((await resendInvitation(input))?.serverError).toContain("in 24 hours");
    const l = await licence(tenant.id);
    const imported = await importRoster({
      tenantSlug: slug,
      licenseId: l.id,
      csv: "a@example.test",
      allAdults: true,
    });
    expect(imported?.serverError).toContain("in 24 hours");
  });
});

describe("programme items are frozen once licensed", () => {
  it("editable before, refused after, and audited when staff change them", async () => {
    const { tenant, owner, staff, slug } = await enterprise();
    const { program, item, extra } = await programme(tenant.id);
    const add = { tenantSlug: slug, programId: program.id, itemType: "COURSE" as const };
    const items = () => db.programItem.count({ where: { programId: program.id } });
    const l = await licence(tenant.id, {
      kind: "PROGRAM",
      programId: program.id,
      scopeAll: false,
      status: "DRAFT",
    });

    actAs(owner);
    expect((await addProgramItem({ ...add, courseId: extra.id }))?.serverError).toBeUndefined();
    expect(await items()).toBe(2);

    await proformaFor(l.id);
    actAs(staff);
    await activateLicense({ licenseId: l.id, reason: PILOT });
    actAs(owner);
    const added = await addProgramItem({ ...add, courseId: extra.id });
    const removed = await removeProgramItem({
      tenantSlug: slug,
      programId: program.id,
      itemId: item.id,
    });
    expect(added?.serverError).toContain("items can't change");
    expect(removed?.serverError).toContain("items can't change");
    expect(await items()).toBe(2);
    expect(await audits("program.items.changed_while_licensed")).toBe(0);

    actAs(staff);
    expect((await addProgramItem({ ...add, courseId: extra.id }))?.serverError).toBeUndefined();
    expect(await items()).toBe(3);
    expect(await audits("program.items.changed_while_licensed")).toBe(1);
  });

  it("a paid draft freezes them too", async () => {
    const { tenant, owner, slug } = await enterprise();
    const { program, extra } = await programme(tenant.id);
    const l = await licence(tenant.id, {
      kind: "PROGRAM",
      programId: program.id,
      scopeAll: false,
      status: "DRAFT",
    });
    await db.payment.create({
      data: {
        licenseId: l.id,
        provider: "MANUAL",
        providerPaymentRef: "R3",
        amountMinor: 100n,
        currency: "INR",
        status: "CAPTURED",
        capturedAt: new Date(),
      },
    });
    actAs(owner);
    const added = await addProgramItem({
      tenantSlug: slug,
      programId: program.id,
      itemType: "COURSE",
      courseId: extra.id,
    });
    expect(added?.serverError).toContain("items can't change");
  });

  it("another organization's programme cannot be edited or activated by id", async () => {
    const mine = await enterprise();
    const theirs = await enterprise();
    const { program } = await programme(theirs.tenant.id);
    actAs(mine.owner);
    const base = { tenantSlug: mine.slug, programId: program.id };
    const edited = await upsertProgram({ ...base, title: "Taken over", slug: "taken-over" });
    const activated = await setProgramStatus({ ...base, status: "ACTIVE" });
    expect(edited?.serverError).toBe("Program not found.");
    expect(activated?.serverError).toBe("Program not found.");
    expect(await db.program.findUniqueOrThrow({ where: { id: program.id } })).toMatchObject({
      title: "Programme",
      status: "DRAFT",
    });
  });
});

describe("team management", () => {
  async function team() {
    const ctx = await enterprise();
    const other = await createUser();
    const row = await db.membership.create({
      data: { organizationId: ctx.tenant.id, userId: other.id, role: "ORG_ADMIN" },
    });
    const ownerRow = (await membership(ctx.tenant.id, ctx.owner.id))!;
    return { ...ctx, other, row, ownerRow };
  }

  it("only an owner changes roles or removes people, and only in their own organization", async () => {
    const t = await team();
    const outsider = await enterprise();
    actAs(t.other); // an ORG_ADMIN
    const own = { tenantSlug: t.slug, membershipId: t.row.id };
    expect((await changeMemberRole({ ...own, role: "ORG_OWNER" }))?.serverError).toContain("permission");
    expect((await removeMember({ ...own, membershipId: t.ownerRow.id }))?.serverError).toContain(
      "permission",
    );
    actAs(outsider.owner);
    const foreign = { tenantSlug: outsider.slug, membershipId: t.row.id };
    expect((await removeMember(foreign))?.serverError).toBe("Member not found.");
    expect((await changeMemberRole({ ...foreign, role: "ORG_STUDENT" }))?.serverError).toBe(
      "Member not found.",
    );
    expect(await membership(t.tenant.id, t.other.id)).toMatchObject({
      role: "ORG_ADMIN",
      status: "ACTIVE",
    });
  });

  it("only an owner invites an admin of a studio; an admin invites instructors", async () => {
    const { tenant, owner } = await createTenant();
    const admin = await createUser();
    await db.membership.create({
      data: { organizationId: tenant.id, userId: admin.id, role: "ORG_ADMIN" },
    });
    const invite = (email: string, role: "ORG_ADMIN" | "ORG_INSTRUCTOR") =>
      inviteMember({ tenantSlug: tenant.slug, email, role });
    actAs(admin);
    expect((await invite("one@example.test", "ORG_ADMIN"))?.serverError).toBe(
      "Only an owner can invite an admin.",
    );
    expect(await db.invitation.count()).toBe(0);
    expect((await invite("two@example.test", "ORG_INSTRUCTOR"))?.data).toEqual({ ok: true });
    actAs(owner);
    expect((await invite("three@example.test", "ORG_ADMIN"))?.data).toEqual({ ok: true });
    actAs(await createUser({ role: "ADMIN" }));
    expect((await invite("four@example.test", "ORG_ADMIN"))?.data).toEqual({ ok: true });
  });

  it("never loses the last owner, also when two owners remove each other at once", async () => {
    const t = await team();
    actAs(t.owner);
    const self = { tenantSlug: t.slug, membershipId: t.ownerRow.id };
    expect((await removeMember(self))?.serverError).toContain("at least one owner");
    expect((await changeMemberRole({ ...self, role: "ORG_ADMIN" }))?.serverError).toContain(
      "at least one owner",
    );

    await changeMemberRole({ tenantSlug: t.slug, membershipId: t.row.id, role: "ORG_OWNER" });
    await Promise.all([
      removeMember(self),
      removeMember({ tenantSlug: t.slug, membershipId: t.row.id }),
    ]);
    expect(
      await db.membership.count({
        where: { organizationId: t.tenant.id, role: "ORG_OWNER", status: "ACTIVE" },
      }),
    ).toBe(1);
    expect(await audits("member.removed")).toBe(1);
  });

  it("removing a member ends their licence seat", async () => {
    const t = await team();
    const l = await licence(t.tenant.id);
    actAs(t.owner);
    await importRoster({ tenantSlug: t.slug, licenseId: l.id, csv: t.other.email, allAdults: true });
    expect(await seatOf(l.id, t.other.email)).toMatchObject({ status: "ACTIVATED" });
    await removeMember({ tenantSlug: t.slug, membershipId: t.row.id });
    expect(await seatOf(l.id, t.other.email)).toMatchObject({ status: "REVOKED" });
  });

  it("removing a member cancels the invitations they sent, and no others", async () => {
    const t = await team();
    const elsewhere = await enterprise();
    const invite = (organizationId: string, inviterId: string, email: string) =>
      db.invitation.create({
        data: {
          organizationId,
          inviterId,
          email,
          tokenHash: `hash-${email}`,
          expiresAt: new Date(Date.now() + DAY),
        },
      });
    await invite(t.tenant.id, t.other.id, "theirs@example.test");
    await invite(t.tenant.id, t.owner.id, "owners@example.test");
    await invite(elsewhere.tenant.id, t.other.id, "elsewhere@example.test");
    actAs(t.owner);
    await removeMember({ tenantSlug: t.slug, membershipId: t.row.id });
    const status = async (email: string) =>
      (await db.invitation.findFirstOrThrow({ where: { email } })).status;
    expect(await status("theirs@example.test")).toBe("CANCELLED");
    expect(await status("owners@example.test")).toBe("PENDING");
    expect(await status("elsewhere@example.test")).toBe("PENDING");
  });

  it("resending replaces the link, and a cancelled invitation cannot be accepted", async () => {
    const t = await team();
    const l = await licence(t.tenant.id);
    const person = await createUser();
    actAs(t.owner);
    await importRoster({ tenantSlug: t.slug, licenseId: l.id, csv: person.email, allAdults: true });
    await vi.waitFor(() => mailedToken(person.email));
    const oldToken = mailedToken(person.email);
    const { id: invitationId } = await db.invitation.findFirstOrThrow();
    const input = { tenantSlug: t.slug, invitationId };

    expect((await resendInvitation(input))?.serverError).toContain("last few minutes");
    // Lapsed and past the cooldown.
    await db.$executeRaw`
      UPDATE invitations SET updated_at = now() - interval '1 day', expires_at = now() - interval '1 hour'`;
    expect((await resendInvitation(input))?.serverError).toBeUndefined();
    const newToken = mailedToken(person.email);
    expect(newToken).not.toBe(oldToken);

    actAs(person);
    expect((await acceptInvitation({ token: oldToken }))?.serverError).toContain("invalid");
    actAs(t.owner);
    expect((await cancelInvitation(input))?.serverError).toBeUndefined();
    actAs(person);
    expect((await acceptInvitation({ token: newToken }))?.serverError).toContain("invalid");
    expect(await membership(t.tenant.id, person.id)).toBeNull();
  });
});

describe("audit rows are written with the change", () => {
  it("a pilot activation leaves one, and a refused one leaves none", async () => {
    const { tenant, staff } = await enterprise();
    const l = await licence(tenant.id, { status: "DRAFT" });
    await proformaFor(l.id);
    actAs(staff);
    await activateLicense({ licenseId: l.id, reason: PILOT });
    await activateLicense({ licenseId: l.id, reason: PILOT }); // no longer a draft
    expect(await audits("license.activated_without_payment")).toBe(1);
  });
});

describe("late grading", () => {
  async function submitted(user: TestUser) {
    const { tenant, owner } = await createTenant();
    const { course, lesson } = await createCourse(tenant.id);
    await db.lesson.update({ where: { id: lesson.id }, data: { type: "ASSIGNMENT" } });
    const assignment = await db.courseAssignment.create({
      data: { organizationId: tenant.id, lessonId: lesson.id, title: "Work", instructions: "Do" },
    });
    const enrollment = await enrol(user, course.id, {
      grant: { startsAt: new Date(Date.now() - 2 * DAY) },
    });
    const submission = await db.assignmentSubmission.create({
      data: {
        assignmentId: assignment.id,
        userId: user.id,
        enrollmentId: enrollment.id,
        attemptNo: 1,
        text: "Done",
        status: "SUBMITTED",
        submittedAt: new Date(),
      },
    });
    return { organizationId: tenant.id, owner, enrollment, submission };
  }

  it.each([
    ["revoked", { revokedAt: new Date(), revokeReason: "REFUNDED" as const }],
    ["past its end date", { expiresAt: new Date(Date.now() - DAY) }],
  ])("does not bring back an enrolment that is %s", async (_name, data) => {
    const { owner, enrollment, submission } = await submitted(await createUser());
    await db.enrollmentGrant.updateMany({ where: { enrollmentId: enrollment.id }, data });
    const before = await db.enrollment.findUniqueOrThrow({ where: { id: enrollment.id } });
    actAs(owner);
    const graded = await gradeAssignmentSubmission({ submissionId: submission.id, scorePoints: 90 });
    expect(graded?.serverError).toBeUndefined(); // the grade itself is kept
    expect(await db.enrollment.findUniqueOrThrow({ where: { id: enrollment.id } })).toEqual(before);
    expect(await db.lessonProgress.count()).toBe(0);
    expect(await db.credential.count()).toBe(0);
  });

  it("nobody grades their own work, not even as owner or by a direct write", async () => {
    const author = await createUser();
    const { submission, organizationId, owner } = await submitted(author);
    await db.membership.create({ data: { organizationId, userId: author.id, role: "ORG_OWNER" } });
    actAs(author);
    const own = await gradeAssignmentSubmission({ submissionId: submission.id, scorePoints: 100 });
    expect(own?.serverError).toBe("This is your own work, so someone else has to grade it.");
    const where = { id: submission.id };
    expect((await db.assignmentSubmission.findUniqueOrThrow({ where })).status).toBe("SUBMITTED");
    await expect(
      db.assignmentSubmission.update({ where, data: { gradedById: author.id } }),
    ).rejects.toThrow(/graded_by_someone_else/);
    actAs(owner);
    const theirs = await gradeAssignmentSubmission({ submissionId: submission.id, scorePoints: 90 });
    expect(theirs?.serverError).toBeUndefined();
  });

  it("still completes a course the learner holds", async () => {
    const { owner, enrollment, submission } = await submitted(await createUser());
    actAs(owner);
    await gradeAssignmentSubmission({ submissionId: submission.id, scorePoints: 90 });
    expect(await db.enrollment.findUniqueOrThrow({ where: { id: enrollment.id } })).toMatchObject({
      completedAt: expect.any(Date),
      progressBps: 10_000,
    });
  });
});

describe("employer exports", () => {
  it("contain only learning the organization paid for", async () => {
    const { tenant, owner } = await enterprise();
    const { program, first, extra } = await programme(tenant.id);
    const l = await licence(tenant.id, {
      kind: "PROGRAM",
      programId: program.id,
      scopeAll: false,
    });
    const learner = await createUser();
    const seat = await db.licenseSeat.create({
      data: { organizationId: tenant.id, licenseId: l.id, userId: learner.id, status: "ACTIVATED", activatedAt: new Date() },
    });
    const cohort = await db.programGroup.create({
      data: { organizationId: tenant.id, programId: program.id, name: "Cohort 1" },
    });
    const pe = await db.programEnrollment.create({
      data: {
        organizationId: tenant.id,
        programGroupId: cohort.id,
        userId: learner.id,
        licenseSeatId: seat.id,
      },
    });
    const paidFor = {
      source: "PROGRAM" as const,
      programEnrollmentId: pe.id,
      licenseId: l.id,
    };
    await enrol(learner, first.id, { grant: paidFor });
    // Their own course, which the programme opens as well.
    const own = await enrol(learner, extra.id);
    await db.enrollmentGrant.create({ data: { enrollmentId: own.id, ...paidFor } });
    for (const kind of ["COMPLETION", "ENGAGEMENT"] as const) {
      const report = await db.reportExport.create({
        data: { organizationId: tenant.id, kind, requestedById: owner.id },
      });
      const done = await generateReport(report.id);
      expect(done?.inlineCsv).toContain(first.title);
      expect(done?.inlineCsv).not.toContain(extra.title);
    }
  });
});
