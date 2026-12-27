import "server-only";

import * as Sentry from "@sentry/nextjs";

import { env } from "@/env";
import type { PrivacyBlocker, PrivacyRequestStatus } from "@/generated/prisma/enums";
import { writeAudit } from "@/lib/audit";
import { BRAND } from "@/lib/brand";
import { oneMonthAfter } from "@/lib/complaints/deadlines";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { formatIstDate, formatIstDateTime } from "@/lib/ist";
import { sanitizeName } from "@/lib/names";
import { notifyStaff, notifyStaffDaily } from "@/lib/observability/staff-notice";
import { isUniqueViolationOn } from "@/lib/prisma-error";
import { BLOCKER_TEXT, ERASE_WAIT_DAYS, OUTCOME, REQUEST_KINDS } from "@/lib/privacy/words";
import { ActionError } from "@/lib/safe-action";

/** Requests of people about their own data: how one begins, who hears of it, and when staff are reminded (ADR 0038). */

const DAY = 86_400_000;
export const PRIVACY_FLAG = "privacy-requests";
/** Not finished. At most one of a kind per person: `privacy_requests_one_open_key`. */
export const OPEN_REQUESTS = ["WAITING_PERIOD", "OPEN", "BLOCKED"] as const satisfies readonly PrivacyRequestStatus[];
/** Holds without Redis too. Making a copy reads every table. */
export const COPIES_PER_DAY = 5;
/** Staff hear of a deadline this long before it. */
const LEAD_DAYS = 7;

export const dataPageUrl = () => `${env.NEXT_PUBLIC_APP_URL}/account/data`;

/** Whether people can use the two forms on their account page. Off until their words are approved. */
export async function dataRequestsOn(): Promise<boolean> {
  const flag = await db.featureFlag.findUnique({ where: { key: PRIVACY_FLAG }, select: { enabled: true } });
  return flag?.enabled ?? false;
}

/** With the switch off, somebody for whom staff opened a request can still download their copy. */
export async function mayDownload(userId: string): Promise<boolean> {
  return (
    (await dataRequestsOn()) ||
    (await db.privacyRequest.count({ where: { userId, kind: "EXPORT", status: "OPEN" } })) > 0
  );
}

type OpenedBy = { complaintId: string; staffId: string } | null;

/** Starts the waiting time of an erasure. The caller has made sure who is asking. Returns whether the email went out. */
export async function openErasure(input: {
  userId: string;
  removeCertificates: boolean;
  keepReviews: boolean;
  openedBy: OpenedBy;
  now?: Date;
}): Promise<{ startsAt: Date; mailed: boolean }> {
  const { userId, removeCertificates, keepReviews, openedBy, now = new Date() } = input;
  const startsAt = new Date(now.getTime() + ERASE_WAIT_DAYS * DAY);
  const { request, user } = await openRequest({
    kind: "ERASE",
    userId,
    openedBy,
    now,
    startsAt,
    removeCertificates,
    keepReviews,
  });
  const mailed = await mailPerson(`privacy-asked/${request.id}`, user, "Your account will be erased", [
    openedBy
      ? "You asked us to erase your account, and we have confirmed that it was you."
      : "Somebody signed in to your account asked us to erase it, and confirmed that it was you.",
    `We erase it after ${formatIstDateTime(startsAt)}, if nothing has to end first. Until then you can stop it on this page, or by writing to us on the complaints page: ${env.NEXT_PUBLIC_APP_URL}/complaints`,
    "If it was not you, stop it now and change your password.",
  ]);
  return { startsAt, mailed };
}

/** Opened by staff from a complaint: the person downloads the copy themselves, and staff do a correction by hand. */
export const openForStaff = (input: {
  kind: "EXPORT" | "CORRECT";
  userId: string;
  openedBy: NonNullable<OpenedBy>;
}) => openRequest({ ...input, now: new Date() });

async function openRequest(input: {
  kind: "EXPORT" | "CORRECT" | "ERASE";
  userId: string;
  openedBy: OpenedBy;
  now: Date;
  startsAt?: Date;
  removeCertificates?: boolean;
  keepReviews?: boolean;
}) {
  const { kind, userId, openedBy, now, startsAt, removeCertificates, keepReviews } = input;
  try {
    return await db.$transaction(async (tx) => {
      const user = await tx.user.findFirst({
        where: { id: userId, erasedAt: null },
        select: { id: true, name: true, email: true, role: true },
      });
      if (!user) throw new ActionError("This account is gone already.");
      if (kind === "ERASE" && user.role !== "USER") throw new ActionError(BLOCKER_TEXT.STAFF_ACCOUNT);
      const request = await tx.privacyRequest.create({
        data: {
          kind,
          userId,
          status: kind === "ERASE" ? "WAITING_PERIOD" : "OPEN",
          startsAt,
          removeCertificates,
          keepReviews,
          dueAt: oneMonthAfter(now),
          complaintId: openedBy?.complaintId,
          handledById: openedBy?.staffId,
          createdAt: now,
        },
      });
      await writeAudit(tx, {
        actorId: openedBy?.staffId ?? userId,
        actorKind: openedBy ? "ADMIN" : "USER",
        action: "privacy.requested",
        entityType: "PrivacyRequest",
        entityId: request.id,
        changes: [{ field: "kind", after: kind }],
      });
      await notifyStaff(tx, {
        category: "COMPLAINT",
        title: `Somebody asked for: ${REQUEST_KINDS[kind].toLowerCase()}`,
        body: `To be done by ${formatIstDate(request.dueAt)}.`,
        actionUrl: "/admin/privacy",
      });
      return { request, user };
    });
  } catch (err) {
    if (isUniqueViolationOn(err, "userId", "kind")) {
      throw new ActionError("There is an open request for this already.");
    }
    throw err;
  }
}

/** Stops an erasure that has not happened yet. */
export async function stopErasure(userId: string, now = new Date()) {
  await db.$transaction(async (tx) => {
    const [stopped] = await tx.privacyRequest.updateManyAndReturn({
      // The erasure holds the row's lock, so either it sees this or this finds it done.
      where: { userId, kind: "ERASE", status: { in: [...OPEN_REQUESTS] }, erasedAt: null },
      data: { status: "WITHDRAWN", blockedBy: [], completedAt: now },
      select: { id: true },
    });
    if (!stopped) throw new ActionError("There is nothing to stop.");
    await writeAudit(tx, {
      actorId: userId,
      actorKind: "USER",
      action: "privacy.withdrawn",
      entityType: "PrivacyRequest",
      entityId: stopped.id,
    });
  });
}

/** Throws when the person has had enough copies today. */
export async function assertCopyAllowed(userId: string, now = new Date()) {
  const made = await db.privacyRequest.count({
    where: { userId, kind: "EXPORT", status: "DONE", completedAt: { gt: new Date(now.getTime() - DAY) } },
  });
  if (made >= COPIES_PER_DAY) throw new ActionError("You have made several copies today. Try again tomorrow.");
}

/** Records that a copy was made. It finishes the request that staff opened, or is a request of its own. */
export async function recordCopy(userId: string, now = new Date()) {
  await db.$transaction(async (tx) => {
    const done = { status: "DONE", completedAt: now, outcomeNote: OUTCOME.copyMade } as const;
    const [open] = await tx.privacyRequest.updateManyAndReturn({
      where: { userId, kind: "EXPORT", status: "OPEN" },
      data: done,
      select: { id: true },
    });
    const { id } =
      open ??
      (await tx.privacyRequest.create({
        data: { userId, kind: "EXPORT", dueAt: oneMonthAfter(now), createdAt: now, ...done },
        select: { id: true },
      }));
    await writeAudit(tx, {
      actorId: userId,
      actorKind: "USER",
      action: "privacy.copy_made",
      entityType: "PrivacyRequest",
      entityId: id,
    });
  });
}

type Person = { name: string; email: string };

/** To the person themselves. A failure is reported and stops nothing. */
export async function mailPerson(
  key: string,
  { name, email }: Person,
  subject: string,
  lines: string[],
  action: { label: string; url: string } | null = { label: "Open your data page", url: dataPageUrl() },
): Promise<boolean> {
  try {
    await sendEmail(
      {
        kind: "case",
        to: email,
        subject: `${subject}: ${BRAND.name}`,
        text: [`Hi ${sanitizeName(name, "there")},`, ...lines].join("\n\n"),
        why: `You got this email because of a request about the ${BRAND.name} account with this address.`,
        ...(action ? { action } : {}),
      },
      { key, timeoutMs: 10_000 },
    );
    return true;
  } catch (err) {
    console.error("[privacy mail]", key);
    Sentry.captureException(err, { tags: { area: "privacy" } });
    return false;
  }
}

export const mailBlocked = (requestId: string, person: Person, blockers: PrivacyBlocker[]) =>
  mailPerson(`privacy-blocked/${requestId}`, person, "We can't erase your account yet", [
    "You asked us to erase your account. Something must end first:",
    blockers.map((b) => `- ${BLOCKER_TEXT[b]}`).join("\n"),
    "We look again every day and erase the account as soon as nothing is in the way. You can still stop it on this page.",
  ]);

/** The last email, to the address that is not in our database any more. */
export const mailErased = (requestId: string, person: Person, outcome: string) =>
  mailPerson(
    `privacy-erased/${requestId}`,
    person,
    "Your account is erased",
    [
      outcome,
      "This is the last email you get from us about this account. If you sign up again with this address, you start as a new person.",
      `For a question or a complaint, write to us at ${env.NEXT_PUBLIC_APP_URL}/complaints.`,
    ],
    null,
  );

/** What waits for staff: everything but an erasure in its waiting time. Once a day, and only when there is something to do. */
export async function remindAboutRequests(now = new Date()) {
  const open = { status: { in: [...OPEN_REQUESTS] } };
  const [byHand, blocked, soon, late] = await Promise.all([
    db.privacyRequest.count({ where: { ...open, kind: { not: "ERASE" } } }),
    db.privacyRequest.count({ where: { status: "BLOCKED" } }),
    db.privacyRequest.count({ where: { ...open, dueAt: { gte: now, lt: new Date(now.getTime() + LEAD_DAYS * DAY) } } }),
    db.privacyRequest.count({ where: { ...open, dueAt: { lt: now } } }),
  ]);
  if (byHand + blocked + soon + late === 0) return { privacyStaffTold: 0 };
  return {
    privacyStaffTold: await notifyStaffDaily(
      "privacy-requests",
      {
        category: "COMPLAINT",
        title: "Requests about personal data are waiting",
        body: `Copies and corrections: ${byHand}. Erasures that something holds up: ${blocked}. Due within ${LEAD_DAYS} days: ${soon}. Past the deadline: ${late}.`,
        actionUrl: "/admin/privacy",
      },
      now,
    ),
  };
}
