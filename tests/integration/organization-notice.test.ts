import { beforeEach, describe, expect, it, vi } from "vitest";

import { confirmOrganizationNotice } from "@/actions/account";
import { importRoster, revokeSeat } from "@/actions/roster";
import { acceptInvitation, declineInvitation } from "@/actions/tenant";
import { POST as stopReminders } from "@/app/api/invitation-reminders/route";
import { keepInvitationsAfterEmailChange } from "@/lib/auth/organizations";
import { loadPersonOrganizations } from "@/lib/consent/organization-records";
import { ORGANIZATION_NOTICE_BODY, ORGANIZATION_NOTICE_KEY } from "@/lib/consent/organization-notice";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { INVITATION_DAILY_LIMIT } from "@/lib/email/outbox";
import { keepSeatsAfterEmailChange } from "@/lib/enterprise/roster";
import { stopLinkToken } from "@/lib/enterprise/invitation-links";
import { istDay, istDayStart } from "@/lib/ist";
import { sweepReminders } from "@/lib/reminders";

import { databaseMessage } from "./support/database-error";
import { createTenant, createUser, type TestUser } from "./support/fixtures";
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
  const { tenant, owner } = await createTenant({ type: "UNIVERSITY" });
  const licence = await db.orgLicense.create({
    data: {
      organizationId: tenant.id,
      kind: "CATALOG",
      scopeAll: true,
      seats,
      startsAt: new Date(Date.now() - DAY),
      endsAt: new Date(Date.now() + 60 * DAY),
      status: "ACTIVE",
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
    await vi.waitFor(() => expect(mail.mock.calls.length).toBe(before + made));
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
      data: { organizationId: tenant.id, userId: person.id, role: "MEMBER" },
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
    await invite("stop@example.test");
    mail.mockClear();
    await sweepReminders(on(3));
    await sweepReminders(on(10));
    expect(mailTo("stop@example.test")).toHaveLength(0);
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
