import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { confirmOrganizationNotice } from "@/actions/account";
import { cancelLicense } from "@/actions/license";
import { changeMemberRole, removeMember, resendInvitation } from "@/actions/members";
import { importRoster, revokeSeat, transferSeat } from "@/actions/roster";
import { acceptInvitation, declineInvitation } from "@/actions/tenant";
import { POST as stopReminders } from "@/app/api/invitation-reminders/route";
import { createOrgInvitation, keepInvitationsAfterEmailChange } from "@/lib/auth/organizations";
import { loadPersonOrganizations } from "@/lib/consent/organization-records";
import { ORGANIZATION_NOTICE_BODY, ORGANIZATION_NOTICE_KEY } from "@/lib/consent/organization-notice";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { INVITATION_DAILY_LIMIT } from "@/lib/email/outbox";
import { DECLINED_REASON } from "@/lib/enterprise/person-invitations";
import { generateReport } from "@/lib/enterprise/reports";
import { activateSeatsForUser, keepSeatsAfterEmailChange } from "@/lib/enterprise/roster";
import { stopLinkToken } from "@/lib/enterprise/invitation-links";
import { istDay, istDayStart } from "@/lib/ist";
import { sweepReminders } from "@/lib/reminders";

import { databaseMessage } from "./support/database-error";
import { createCourse, createTenant, createUser, enrol, type TestUser } from "./support/fixtures";
import { actAs } from "./support/session";

/** Invitations from a college: the notice, the reminders, and a person who changes their address. */

const DAY = 86_400_000;
const mail = vi.mocked(sendEmail);
/** Ten in the morning in India, `days` after today. */
const on = (days: number) => istDayStart(istDay(new Date()) + days, 10);
const mailTo = (email: string) => mail.mock.calls.filter(([m]) => m.to === email);
const tokenIn = (text = "") => /accept-invitation\/(\S+)/.exec(text)![1]!;

beforeEach(() => {
  mail.mockReset();
  mail.mockResolvedValue({ id: "resend_1" });
});

async function college(seats = 5) {
  const { tenant, owner } = await createTenant({ type: "COLLEGE" });
  const licence = await db.license.create({
    data: {
      organizationId: tenant.id,
      kind: "CATALOG",
      scopeAll: true,
      seats,
      startsAt: new Date(Date.now() - DAY),
      endsAt: new Date(Date.now() + 60 * DAY),
      status: "ACTIVE",
      activatedAt: new Date(),
    },
  });
  /** Imports the addresses and waits until the invitations that this makes are mailed. */
  const invite = async (...emails: string[]) => {
    actAs(owner);
    const before = mail.mock.calls.length;
    const invitations = await db.invitation.count();
    const result = await importRoster({
      tenantSlug: tenant.slug,
      licenseId: licence.id,
      csv: emails.join("\n"),
      allAdults: true,
    });
    const made = (await db.invitation.count()) - invitations;
    // They go out in small batches with a pause between them.
    await vi.waitFor(() => expect(mail.mock.calls.length).toBe(before + made), { timeout: 15_000 });
    return result?.data;
  };
  const seatRows = () => db.licenseSeat.findMany({ where: { licenseId: licence.id } });
  return { tenant, owner, licence, invite, seatRows };
}

const lastToken = (email: string) => tokenIn(mailTo(email).at(-1)![0].text);
const answer = (token: string) => ({ token, notice: ORGANIZATION_NOTICE_KEY });

async function changeEmail(user: TestUser): Promise<TestUser> {
  const email = `new-${user.email}`;
  await db.user.update({ where: { id: user.id }, data: { email } });
  await keepInvitationsAfterEmailChange(user.id, user.email);
  await keepSeatsAfterEmailChange(user.id, user.email, email);
  return { ...user, email };
}

describe("the notice", () => {
  it("is recorded with the acceptance, for that organization and with its exact words", async () => {
    const { tenant, invite } = await college();
    const person = await createUser();
    await invite(person.email);
    actAs(person);
    const token = lastToken(person.email);
    // Without the text that is current now nothing is accepted.
    for (const notice of [undefined, "an-older-text"]) {
      expect((await acceptInvitation({ token, notice }))?.serverError).toContain("read first");
    }
    expect(await db.membership.count({ where: { userId: person.id } })).toBe(0);

    expect((await acceptInvitation(answer(token)))?.data?.ok).toBe(true);
    const records = await db.consentRecord.findMany({ include: { noticeVersion: true } });
    expect(records).toMatchObject([
      {
        userId: person.id,
        organizationId: tenant.id,
        purpose: "ORGANIZATION_ACCESS",
        decision: "GRANTED",
        noticeVersion: { version: 1, body: ORGANIZATION_NOTICE_BODY },
      },
    ]);
    expect(await loadPersonOrganizations(person.id)).toMatchObject([{ upToDate: true, left: false }]);
  });

  it("a declined invitation is recorded, gives nothing and cannot be accepted later", async () => {
    const { invite, seatRows } = await college();
    const person = await createUser();
    await invite(person.email);
    actAs(await createUser());
    const token = lastToken(person.email);
    expect((await declineInvitation(answer(token)))?.serverError).toContain("different email");
    actAs(person);
    expect((await declineInvitation(answer(token)))?.data).toEqual({ ok: true });
    expect((await acceptInvitation(answer(token)))?.serverError).toContain("invalid");
    expect(await db.consentRecord.findMany()).toMatchObject([{ decision: "DECLINED" }]);
    expect(await seatRows()).toMatchObject([{ status: "INVITED", userId: null }]);
  });

  it("someone already in is asked to read a new text, and only they can confirm it", async () => {
    const { tenant } = await college();
    const person = await createUser();
    await db.membership.create({
      data: { organizationId: tenant.id, userId: person.id, role: "ORG_STUDENT" },
    });
    expect(await loadPersonOrganizations(person.id)).toMatchObject([{ upToDate: false, readAt: null }]);
    const input = { organizationId: tenant.id, notice: ORGANIZATION_NOTICE_KEY };
    actAs(await createUser());
    expect((await confirmOrganizationNotice(input))?.serverError).toBeDefined();
    actAs(person);
    expect((await confirmOrganizationNotice(input))?.data).toEqual({ ok: true });
    expect(await loadPersonOrganizations(person.id)).toMatchObject([{ upToDate: true }]);
    expect(await db.consentRecord.count()).toBe(1);
  });

  it("the database refuses an answer without its organization", async () => {
    const user = await createUser();
    const notice = await db.noticeVersion.create({
      data: { purpose: "ORGANIZATION_ACCESS", version: 1, body: "x" },
    });
    const refused = await db.consentRecord
      .create({
        data: {
          userId: user.id,
          purpose: "ORGANIZATION_ACCESS",
          noticeVersionId: notice.id,
          decision: "GRANTED",
        },
      })
      .catch((err: unknown) => err);
    expect(databaseMessage(refused)).toContain("consent_records_organization_matches_purpose");
  });
});

describe("reminders of an invitation", () => {
  const stop = (token: string) =>
    stopReminders(
      new Request("http://localhost:3000/api/invitation-reminders", {
        method: "POST",
        body: new URLSearchParams({ token }),
      }),
    );

  it("go to an address without an account on day 3 and day 10, and then stop", async () => {
    const { invite } = await college();
    await invite("nobody@example.test");
    mail.mockClear();
    for (let day = 1; day <= 20; day += 1) {
      await sweepReminders(on(day));
      await sweepReminders(on(day));
      expect(mailTo("nobody@example.test")).toHaveLength(day < 3 ? 0 : day < 10 ? 1 : 2);
    }
    // The stored text holds neither link.
    for (const row of await db.outboxEmail.findMany()) {
      expect(row.userId).toBeNull();
      expect(row.text).not.toContain("http");
    }
  });

  it("carry a link that works for the invited person", async () => {
    const { invite, seatRows } = await college();
    const person = await createUser();
    await invite(person.email);
    await sweepReminders(on(3));
    actAs(person);
    expect((await acceptInvitation(answer(lastToken(person.email))))?.data?.ok).toBe(true);
    expect(await seatRows()).toMatchObject([{ status: "ACTIVATED", userId: person.id }]);
    mail.mockClear();
    await sweepReminders(on(10));
    expect(mail).not.toHaveBeenCalled();
  });

  it("are not sent once the invitation is declined, its seat is ended or its time is over", async () => {
    const { tenant, owner, invite, seatRows } = await college();
    const person = await createUser();
    await invite(person.email, "ended@example.test", "lapsed@example.test");
    actAs(person);
    await declineInvitation(answer(lastToken(person.email)));
    actAs(owner);
    const ended = (await seatRows()).find((s) => s.inviteEmail === "ended@example.test")!;
    await revokeSeat({ tenantSlug: tenant.slug, seatId: ended.id });
    await db.invitation.updateMany({
      where: { email: "lapsed@example.test" },
      data: { expiresAt: new Date() },
    });
    mail.mockClear();
    await sweepReminders(on(3));
    await sweepReminders(on(10));
    expect(mail).not.toHaveBeenCalled();
  });

  it("stop from the link, by a POST only, also for a later invitation of the same college", async () => {
    const { tenant, owner, invite, seatRows } = await college();
    await invite("stop@example.test", "other@example.test");
    await sweepReminders(on(3));
    const text = mailTo("stop@example.test").at(-1)![0].text!;
    const token = /invitation-reminders\/(\S+)/.exec(text)![1]!;
    expect((await stop(`${token}x`)).status).toBe(400);
    expect(await db.invitation.count({ where: { remindersStoppedAt: { not: null } } })).toBe(0);

    const answers = [await stop(token), await stop(token), await stop(stopLinkToken(crypto.randomUUID()))];
    // The same for a second press and for an invitation that is gone.
    expect(answers.map((r) => [r.status, r.headers.get("location")])).toEqual(
      Array(3).fill([303, "/invitation-reminders/stopped"]),
    );
    const invitation = await db.invitation.findFirstOrThrow({ where: { email: "stop@example.test" } });
    expect(invitation.status).toBe("PENDING"); // the invitation itself stays open

    const seat = (await seatRows()).find((s) => s.inviteEmail === "stop@example.test")!;
    actAs(owner);
    await revokeSeat({ tenantSlug: tenant.slug, seatId: seat.id });
    mail.mockClear();
    // Whoever pressed it, the college can still invite the address: one email, and no reminders.
    expect(await invite("stop@example.test")).toMatchObject({ invited: 1, rejected: [] });
    expect(mailTo("stop@example.test")).toHaveLength(1);
    await sweepReminders(on(3));
    await sweepReminders(on(10));
    expect(mailTo("stop@example.test")).toHaveLength(1);
    expect(mailTo("other@example.test")).toHaveLength(1);
  });

  it("of a large roster are spread over days and leave room for other reminders", async () => {
    const people = INVITATION_DAILY_LIMIT + 3;
    const { invite } = await college(people);
    await invite(...Array.from({ length: people }, (_, i) => `p${i}@example.test`));
    mail.mockClear();
    expect(await sweepReminders(on(3))).toMatchObject({ sent: INVITATION_DAILY_LIMIT, limitReached: false });
    await sweepReminders(on(4));
    await sweepReminders(on(5));
    expect(new Set(mail.mock.calls.map(([m]) => m.to)).size).toBe(people);
    expect(mail).toHaveBeenCalledTimes(people);
  });
});

describe("a person who changes their address while an invitation waits", () => {
  it("can use the emailed link with the new address, and gets the seat", async () => {
    const { invite, seatRows } = await college();
    const person = await createUser();
    await invite(person.email);
    const token = lastToken(person.email);
    const moved = await changeEmail(person);
    actAs(moved);
    expect((await acceptInvitation(answer(token)))?.data?.ok).toBe(true);
    expect(await seatRows()).toMatchObject([
      { status: "ACTIVATED", userId: person.id, inviteEmail: person.email },
    ]);
  });

  it("gets nothing without the link, and the next holder of the old address still can accept", async () => {
    const { invite, seatRows } = await college();
    const former = await createUser();
    await invite(former.email);
    const token = lastToken(former.email); // in the mailbox, which now belongs to someone else
    const moved = await changeEmail(former);
    actAs(moved);
    const { id } = await db.invitation.findFirstOrThrow();
    expect((await acceptInvitation(answer(`${id}.forged-forged-forged`)))?.serverError).toContain("invalid");

    const next = await createUser();
    await db.user.update({ where: { id: next.id }, data: { email: former.email } });
    // Reminders keep going to the address the college typed, never to the former holder's new one.
    mail.mockClear();
    await sweepReminders(on(3));
    expect(mailTo(former.email)).toHaveLength(1);
    expect(mailTo(moved.email)).toHaveLength(0);

    actAs({ ...next, email: former.email });
    expect((await acceptInvitation(answer(token)))?.data?.ok).toBe(true);
    expect(await seatRows()).toMatchObject([{ status: "ACTIVATED", userId: next.id }]);
  });

  it("a stranger with the link gets nothing", async () => {
    const { invite } = await college();
    await invite("someone@example.test");
    actAs(await createUser());
    const refused = await acceptInvitation(answer(lastToken("someone@example.test")));
    expect(refused?.serverError).toContain("different email address");
  });

  it("never gets a second seat from an import of the old or the new address", async () => {
    const { invite, seatRows } = await college(1); // full, so the new address needs no free seat
    const person = await createUser();
    await invite(person.email);
    const moved = await changeEmail(person);

    expect(await invite(person.email, moved.email)).toMatchObject({
      invited: 0,
      alreadySeated: 2,
      rejected: [],
    });
    // The college typed the new address, so that one is invited too; the roster still shows the old one.
    expect(await seatRows()).toMatchObject([{ status: "INVITED", inviteEmail: person.email }]);
    actAs(moved);
    expect((await acceptInvitation(answer(lastToken(moved.email))))?.data?.ok).toBe(true);
    expect(await invite(person.email, moved.email)).toMatchObject({ invited: 0, alreadySeated: 2 });
    expect(await seatRows()).toMatchObject([{ status: "ACTIVATED", userId: person.id }]);
  });

  it("keeps one seat when both addresses were on the roster from the start", async () => {
    const { invite, seatRows } = await college();
    const person = await createUser();
    await invite(person.email, `new-${person.email}`);
    await changeEmail(person);
    expect((await seatRows()).filter((s) => s.userId === person.id)).toHaveLength(0);
  });

  it("ending the waiting seat cancels the invitations to both addresses", async () => {
    const { tenant, owner, invite, seatRows } = await college();
    const person = await createUser();
    await invite(person.email);
    const moved = await changeEmail(person);
    await invite(moved.email);
    expect(await db.invitation.count({ where: { status: "PENDING" } })).toBe(2);
    actAs(owner);
    await revokeSeat({ tenantSlug: tenant.slug, seatId: (await seatRows())[0]!.id });
    expect(await db.invitation.count({ where: { status: "PENDING" } })).toBe(0);
  });
});

describe("addresses that look alike", () => {
  it("an underscore matches only itself, so one person never gets another's seat or invitation", async () => {
    const { tenant, owner, licence, invite, seatRows } = await college();
    const other = await createUser();
    await db.user.update({ where: { id: other.id }, data: { email: "john.doe@example.test" } });
    await db.membership.create({
      data: { organizationId: tenant.id, userId: other.id, role: "ORG_STUDENT" },
    });
    // Neither "already a member" nor "already seated" because of the other person.
    expect(await invite("john_doe@example.test")).toMatchObject({ invited: 1, alreadySeated: 0 });
    expect(mailTo("john_doe@example.test")).toHaveLength(1);

    expect(await activateSeatsForUser(other.id, "john.doe@example.test")).toBe(0);
    expect(await seatRows()).toMatchObject([{ status: "INVITED", userId: null }]);

    // Removing one leaves the other's seat and invitation alone.
    actAs(owner);
    const { id: membershipId } = await db.membership.findFirstOrThrow({ where: { userId: other.id } });
    await removeMember({ tenantSlug: tenant.slug, membershipId });
    expect(await seatRows()).toMatchObject([{ status: "INVITED", inviteEmail: "john_doe@example.test" }]);
    expect((await db.invitation.findFirstOrThrow()).status).toBe("PENDING");

    // And the other way round: the pattern is the account's address.
    const underscore = await createUser();
    await db.user.update({ where: { id: underscore.id }, data: { email: "jane_doe@example.test" } });
    await db.membership.create({
      data: { organizationId: tenant.id, userId: underscore.id, role: "ORG_STUDENT" },
    });
    await invite("jane.doe@example.test");
    expect(await activateSeatsForUser(underscore.id, "jane_doe@example.test")).toBe(0);
    await keepSeatsAfterEmailChange(underscore.id, "jane_doe@example.test", "jane2@example.test");
    expect(await db.licenseSeat.count({ where: { licenseId: licence.id, userId: { not: null } } })).toBe(0);
  });

  it("the database refuses a seat under an address that is not in lower case", async () => {
    const { tenant, licence } = await college();
    const refused = await db.licenseSeat
      .create({
        data: { organizationId: tenant.id, licenseId: licence.id, inviteEmail: "Asha@Example.test" },
      })
      .catch((err: unknown) => err);
    expect(databaseMessage(refused)).toContain("license_seats_invite_email_lower_case");
  });
});

describe("somebody who was removed", () => {
  it("cannot come back through an older invitation, under any address they had", async () => {
    const { tenant, owner, licence, invite } = await college();
    // A credit pool, so that being a member is worth something.
    await db.license.create({
      data: {
        organizationId: tenant.id,
        kind: "CREDIT_POOL",
        seats: 0,
        startsAt: new Date(Date.now() - DAY),
        endsAt: new Date(Date.now() + 60 * DAY),
        status: "ACTIVE",
        activatedAt: new Date(),
      },
    });
    const person = await createUser();
    await invite(person.email);
    const tokens = [lastToken(person.email)];
    const second = await changeEmail(person);
    await invite(second.email);
    tokens.push(lastToken(second.email));
    const third = await changeEmail(second);
    // Invited again under today's address, from the team form or another licence.
    const created = await createOrgInvitation({
      organizationId: tenant.id,
      email: third.email,
      role: "ORG_STUDENT",
      inviterId: owner.id,
    });
    if (!created.ok) throw new Error(created.reason);

    actAs(third);
    expect((await acceptInvitation(answer(created.token)))?.data?.ok).toBe(true);
    expect(await db.invitation.count({ where: { status: "PENDING" } })).toBe(0);
    expect(await invite(second.email)).toMatchObject({ invited: 0, alreadySeated: 1 });

    actAs(owner);
    const { id: membershipId } = await db.membership.findFirstOrThrow({ where: { userId: person.id } });
    await removeMember({ tenantSlug: tenant.slug, membershipId });
    actAs(third);
    for (const token of tokens) {
      expect((await acceptInvitation(answer(token)))?.serverError).toContain("invalid");
    }
    expect(await db.licenseSeat.count({ where: { licenseId: licence.id, status: { not: "REVOKED" } } })).toBe(0);
    mail.mockClear();
    await sweepReminders(on(3));
    expect(mail).not.toHaveBeenCalled();
  });

  it("an invitation that gives a role with powers does not follow a change of address", async () => {
    const { tenant, owner } = await college();
    const person = await createUser();
    const created = await createOrgInvitation({
      organizationId: tenant.id,
      email: person.email,
      role: "ORG_ADMIN",
      inviterId: owner.id,
    });
    if (!created.ok) throw new Error(created.reason);
    actAs(await changeEmail(person));
    expect((await acceptInvitation(answer(created.token)))?.serverError).toContain("different email");
    expect((await db.invitation.findFirstOrThrow()).movedToUserId).toBeNull();
  });
});

describe("after someone declined", () => {
  it("no import or transfer writes again, the admin is told why, and only an owner can send it again", async () => {
    const { tenant, owner, licence, invite, seatRows } = await college();
    const person = await createUser();
    await invite(person.email, "other@example.test");
    actAs(person);
    await declineInvitation(answer(lastToken(person.email)));
    mail.mockClear();
    expect(await invite(person.email)).toMatchObject({ alreadySeated: 1 });

    const seat = (await seatRows()).find((s) => s.inviteEmail === person.email)!;
    actAs(owner);
    await revokeSeat({ tenantSlug: tenant.slug, seatId: seat.id });
    expect(await invite(person.email)).toMatchObject({
      invited: 0,
      rejected: [{ email: person.email, reason: DECLINED_REASON }],
    });
    const other = (await seatRows()).find((s) => s.inviteEmail === "other@example.test")!;
    const moved = await transferSeat({
      tenantSlug: tenant.slug,
      seatId: other.id,
      newEmail: person.email,
      isAdult: true,
    });
    expect(moved?.serverError).toBe(DECLINED_REASON);
    expect(mailTo(person.email)).toHaveLength(0);

    await db.$executeRaw`UPDATE invitations SET updated_at = now() - interval '1 day'`;
    const invitation = await db.invitation.findFirstOrThrow({ where: { email: person.email } });
    const input = { tenantSlug: tenant.slug, invitationId: invitation.id };
    expect((await resendInvitation(input))?.serverError).toBeUndefined();
    actAs(person);
    expect((await acceptInvitation(answer(lastToken(person.email))))?.data?.ok).toBe(true);
    expect(await db.licenseSeat.count({ where: { licenseId: licence.id, userId: person.id } })).toBe(0);
  });

  it("the other address of the same person counts as declined too", async () => {
    const { invite } = await college();
    const person = await createUser();
    await invite(person.email);
    const moved = await changeEmail(person);
    await invite(moved.email);
    actAs(moved);
    await declineInvitation(answer(lastToken(moved.email)));
    expect(await db.invitation.findMany({ select: { status: true } })).toEqual([
      { status: "DECLINED" },
      { status: "DECLINED" },
    ]);
    mail.mockClear();
    expect(await invite(moved.email)).toMatchObject({
      rejected: [{ email: moved.email, reason: DECLINED_REASON }],
    });
    expect(mail).not.toHaveBeenCalled();
  });
});

it("an invitation made before they lasted 14 days gets no reminder", async () => {
  const { invite } = await college();
  await invite("early@example.test");
  await db.invitation.updateMany({ data: { expiresAt: new Date(Date.now() + 3 * DAY) } });
  mail.mockClear();
  for (const day of [0, 1, 2, 3]) await sweepReminders(on(day));
  expect(mail).not.toHaveBeenCalled();
});

describe("the files of an organization", () => {
  async function seated() {
    const org = await college();
    const person = await createUser();
    await org.invite(person.email);
    actAs(person);
    await acceptInvitation(answer(lastToken(person.email)));
    const { tenant: seller } = await createTenant();
    const { course } = await createCourse(seller.id);
    const enrollment = await enrol(person, course.id, {
      progressBps: 4000,
      grant: { source: "ORG_LICENSE", licenseId: org.licence.id },
    });
    await db.enrollment.update({
      where: { id: enrollment.id },
      data: { lastActivityAt: new Date() },
    });
    const csv = async () => {
      const report = await db.reportExport.create({
        data: { organizationId: org.tenant.id, kind: "ENGAGEMENT", requestedById: org.owner.id },
      });
      return (await generateReport(report.id))!.inlineCsv!;
    };
    const rename = () =>
      db.user.update({
        where: { id: person.id },
        data: { name: "Changed Later", email: "later@example.test" },
      });
    return { ...org, person, course, enrollment, csv, rename };
  }

  it("say how active someone was, never when", async () => {
    const { csv, person } = await seated();
    const text = await csv();
    expect(text).toContain(`${person.email},`);
    expect(text).toContain("active this week");
    expect(text).not.toMatch(/\d{2}:\d{2}/);
  });

  it.each(["seat", "membership", "licence"])(
    "keep name and email of the day the person left, when it ends with the %s",
    async (what) => {
      const { tenant, owner, licence, person, csv, rename, seatRows } = await seated();
      await rename();
      expect(await csv()).toContain("later@example.test"); // still in it
      await db.user.update({ where: { id: person.id }, data: { name: person.name, email: person.email } });

      actAs(owner);
      const tenantSlug = tenant.slug;
      if (what === "seat") await revokeSeat({ tenantSlug, seatId: (await seatRows())[0]!.id });
      if (what === "licence") await cancelLicense({ tenantSlug, licenseId: licence.id });
      if (what === "membership") {
        const { id } = await db.membership.findFirstOrThrow({ where: { userId: person.id } });
        await removeMember({ tenantSlug, membershipId: id });
      }
      await rename();
      const text = await csv();
      expect(text).toContain(person.email);
      expect(text).toContain(person.name);
      expect(text).not.toContain("later@example.test");
      expect(text).not.toContain("Changed Later");
    },
  );

  it("show someone who comes back as they are now", async () => {
    const { tenant, owner, person, csv, rename, invite, seatRows } = await seated();
    actAs(owner);
    await revokeSeat({ tenantSlug: tenant.slug, seatId: (await seatRows())[0]!.id });
    await rename();
    await invite("later@example.test");
    actAs({ ...person, email: "later@example.test" });
    await acceptInvitation(answer(lastToken("later@example.test")));
    expect(await csv()).toContain("later@example.test");
    expect(await db.membership.findFirstOrThrow({ where: { userId: person.id } })).toMatchObject({
      status: "ACTIVE",
      leftName: null,
      leftEmail: null,
    });
  });

  it("show a member who gets a role with powers as they are now", async () => {
    const { tenant, owner, licence, person, rename } = await seated();
    actAs(owner);
    await cancelLicense({ tenantSlug: tenant.slug, licenseId: licence.id });
    await rename();
    const mine = () => db.membership.findFirstOrThrow({ where: { userId: person.id } });
    const { id: membershipId, leftEmail } = await mine();
    expect(leftEmail).toBe(person.email);
    const result = await changeMemberRole({ tenantSlug: tenant.slug, membershipId, role: "ORG_ADMIN" });
    expect(result?.serverError).toBeUndefined();
    expect(await mine()).toMatchObject({ role: "ORG_ADMIN", leftName: null, leftEmail: null });
  });

  it("made before the change are withdrawn, and people who had left are kept as they are", async () => {
    const { tenant, owner, licence, person, csv } = await seated();
    await csv();
    const staying = await createUser();
    await db.membership.create({
      data: { organizationId: tenant.id, userId: staying.id, role: "ORG_STUDENT" },
    });
    /** Runs the data changes of the migration again; each can be repeated. */
    const migrate = async () => {
      const file =
        "prisma/migrations/20261227010000_organization_notice_and_seat_reminders/migration.sql";
      const updates = readFileSync(file, "utf8")
        // The table has another name since 20261228000000.
        .replaceAll('"org_licenses"', '"licenses"')
        // And the role since 20270103000000.
        .replaceAll("'MEMBER'", "'ORG_STUDENT'")
        .match(/^UPDATE [^;]*;/gm)!;
      expect(updates).toHaveLength(5);
      for (const sql of updates) await db.$executeRawUnsafe(sql);
    };
    const left = (userId: string) =>
      db.membership.findFirstOrThrow({ where: { userId }, select: { leftEmail: true } });

    await migrate();
    expect(await db.reportExport.findMany()).toMatchObject([
      { status: "FAILED", inlineCsv: null, fileAssetId: null },
    ]);
    expect(await left(person.id)).toEqual({ leftEmail: null });

    await db.license.update({ where: { id: licence.id }, data: { status: "EXPIRED" } });
    await migrate();
    expect(await left(person.id)).toEqual({ leftEmail: person.email });
    // Never had a seat, and staff leave with their membership.
    expect(await left(staying.id)).toEqual({ leftEmail: null });
    expect(await left(owner.id)).toEqual({ leftEmail: null });
  });

  it("leave out what a second organization paid for after the first one's access ended", async () => {
    const first = await seated();
    const second = await college();
    await db.enrollmentGrant.create({
      data: {
        enrollmentId: first.enrollment.id,
        source: "ORG_LICENSE",
        licenseId: second.licence.id,
      },
    });
    actAs(first.owner);
    await revokeSeat({
      tenantSlug: first.tenant.slug,
      seatId: (await first.seatRows())[0]!.id,
    });
    await db.enrollment.update({
      where: { id: first.enrollment.id },
      data: { progressBps: 9000, lastActivityAt: new Date(Date.now() + 60_000) },
    });
    expect(await first.csv()).not.toContain(first.course.title);
  });
});
