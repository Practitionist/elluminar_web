import "server-only";

import * as Sentry from "@sentry/nextjs";

import { env } from "@/env";
import type { Complaint } from "@/generated/prisma/client";
import { BRAND } from "@/lib/brand";
import { COMPLAINT_KINDS, WAITING } from "@/lib/complaints/kinds";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import type { EmailContent } from "@/lib/email/layout";
import { formatIstDateTime } from "@/lib/ist";
import { sanitizeName } from "@/lib/names";
import { whoGets } from "@/lib/notices/choices";
import { timeIsUp, type Until } from "@/lib/timed-steps";

/**
 * Email about complaints. The form is open to anyone, so an address typed on it may be somebody else's.
 * Such an address never gets a word of what was typed: only the number, and where to read the complaint
 * with it. Someone signed in has proven theirs and gets the full copy. Both are counted in the database,
 * so the limits hold without Redis; over one, the complaint is still recorded and its copy is on the screen.
 */

/** Emails a day to one address that no account has proven. */
export const COPIES_PER_ADDRESS = 3;
/** Copies a day in all. Resend's free plan sends 100 emails a day, sign-up and receipts among them. */
export const COPIES_PER_DAY = 20;
/** Urgent mail a day to our own grievance officer. Copies do not use it up. */
export const URGENT_PER_DAY = 20;
/** Unsent mail the daily job tries in one run. */
const RETRY_BATCH = 10;
const SEND_TIMEOUT_MS = 10_000;
/** An email to an unproven address is of no use to its owner days later. */
const UNPROVEN_FOR_MS = 86_400_000;
/** Any constant: it only has to be the same for every claim. */
const CLAIM_LOCK = 26_002;

export const complaintsUrl = () => `${env.NEXT_PUBLIC_APP_URL}/complaints`;

type Recorded = Pick<
  Complaint,
  "number" | "kind" | "name" | "email" | "reference" | "text" | "createdAt" | "acknowledgeBy" | "resolveBy"
>;

/** The complaint exactly as it was recorded. It is on the screen at once, and mailed only to a proven address. */
export const complaintCopy = (c: Recorded) =>
  [
    `Complaint number: ${c.number}`,
    `Received: ${formatIstDateTime(c.createdAt)}`,
    `About: ${COMPLAINT_KINDS[c.kind]}`,
    `Name: ${c.name}`,
    `Email: ${c.email}`,
    ...(c.reference ? [`Order number or link: ${c.reference}`] : []),
    "",
    "What you wrote:",
    c.text,
    "",
    `We confirm that we have read it by ${formatIstDateTime(c.acknowledgeBy)}, and settle it by ${formatIstDateTime(c.resolveBy)}.`,
  ].join("\n");

/** Sends one message. False when it could not go out; the cause is reported and nothing else fails. */
async function deliver(
  key: string,
  to: string,
  subject: string,
  lines: string[],
  {
    kind = "case",
    userId = null,
    why,
    action = seeComplaint(),
  }: {
    kind?: "case" | "staff";
    userId?: string | null;
    why: string;
    action?: EmailContent["action"];
  },
): Promise<boolean> {
  // An erased person gets nothing, and it must not be tried again. A banned one does get this.
  if (userId && !(await whoGets(kind, "EMAIL", [userId])).has(userId)) return true;
  try {
    await sendEmail(
      { kind, to, subject, text: lines.join("\n\n"), why, action },
      { key, timeoutMs: SEND_TIMEOUT_MS },
    );
    return true;
  } catch (err) {
    console.error("[complaint mail]", key);
    Sentry.captureException(err, { tags: { area: "complaints" } });
    return false;
  }
}

const isProven = (complaint: Complaint) => complaint.userId !== null;
/** A typed name is typed text too. */
const greeting = (complaint: Complaint) =>
  isProven(complaint) ? `Hi ${sanitizeName(complaint.name, "there")},` : "Hello,";
const seeComplaint = () => ({ label: "See your complaint", url: complaintsUrl() });
const why = (complaint: Complaint) => ({
  userId: complaint.userId,
  why: isProven(complaint)
    ? "You got this email because you sent us a complaint."
    : "You got this email because this address was typed on our complaints form.",
});
const IGNORE = "If you did not send us anything, someone typed your address by mistake. You can ignore this email.";

/**
 * Takes a place among today's emails before anything is sent. One claim at a time, so that requests that
 * come together cannot all take the last place. A place stays used when the sending then fails.
 */
async function claim(
  complaint: Complaint,
  column: "copyClaimedAt" | "urgentClaimedAt",
  now: Date,
): Promise<boolean> {
  const midnight = new Date(new Date(now).setUTCHours(0, 0, 0, 0));
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CLAIM_LOCK}::bigint)`;
    const today = { id: { not: complaint.id }, [column]: { gte: midnight } };
    const limit = column === "copyClaimedAt" ? COPIES_PER_DAY : URGENT_PER_DAY;
    if ((await tx.complaint.count({ where: today })) >= limit) return false;
    if (column === "copyClaimedAt" && !isProven(complaint)) {
      const toAddress = await tx.complaint.count({ where: { ...today, email: complaint.email } });
      if (toAddress >= COPIES_PER_ADDRESS) return false;
    }
    await tx.complaint.update({ where: { id: complaint.id }, data: { [column]: now } });
    return true;
  });
}

/** The copy, or for an unproven address the way to it. */
export async function mailCopy(complaint: Complaint, now = new Date()): Promise<boolean> {
  if (!(await claim(complaint, "copyClaimedAt", now))) return false;
  const sent = await deliver(
    `complaint-copy/${complaint.id}`,
    complaint.email,
    `Your complaint ${complaint.number} to ${BRAND.name}`,
    isProven(complaint)
      ? [
          greeting(complaint),
          `This is a copy of your complaint as we recorded it. Keep the number. You can see where it stands at ${complaintsUrl()}.`,
          complaintCopy(complaint),
        ]
      : [
          greeting(complaint),
          `We have recorded a complaint with the number ${complaint.number}. To read it and to see where it stands, open ${complaintsUrl()} and type this number and your email address.`,
          IGNORE,
        ],
    why(complaint),
  );
  if (sent) {
    // A message held back by the delivery guard counts as sent: it is a preview, not a failure.
    await db.complaint.updateMany({
      where: { id: complaint.id, copySentAt: null },
      data: { copySentAt: now },
    });
  }
  return sent;
}

export const mailAcknowledgement = (complaint: Complaint) =>
  deliver(
    `complaint-read/${complaint.id}`,
    complaint.email,
    `We have read your complaint ${complaint.number}`,
    [
      greeting(complaint),
      `Our grievance officer has read your complaint ${complaint.number}. You get an answer by ${formatIstDateTime(complaint.resolveBy)}.`,
      `You can see where it stands at ${complaintsUrl()}.`,
    ],
    why(complaint),
  );

export async function mailAnswer(complaint: Complaint, now = new Date()): Promise<boolean> {
  const sent = await deliver(
    `complaint-answer/${complaint.id}`,
    complaint.email,
    `The answer to your complaint ${complaint.number}`,
    [
      greeting(complaint),
      complaint.answer ?? "",
      // The copy never went out, and this is the last email.
      ...(isProven(complaint) && !complaint.copySentAt ? [complaintCopy(complaint)] : []),
      `This closes complaint ${complaint.number}. If it does not settle the matter, send a new complaint with this number at ${complaintsUrl()}, or call the National Consumer Helpline on 1915.`,
    ],
    why(complaint),
  );
  if (sent) {
    await db.complaint.updateMany({
      where: { id: complaint.id, status: "CLOSED", answerSentAt: null },
      data: { answerSentAt: now },
    });
  }
  return sent;
}

/** For the kinds where hours count. Says nothing of what was written. */
export async function mailUrgentNotice(complaint: Complaint, now = new Date()): Promise<void> {
  const settings = await db.platformSettings.findUnique({
    where: { id: 1 },
    select: { grievanceEmail: true },
  });
  if (!settings?.grievanceEmail || !(await claim(complaint, "urgentClaimedAt", now))) return;
  await deliver(
    `complaint-urgent/${complaint.id}`,
    settings.grievanceEmail,
    `Urgent complaint ${complaint.number}: decide by ${formatIstDateTime(complaint.resolveBy)}`,
    [
      `A complaint asks for something to be taken down. The law gives us until ${formatIstDateTime(complaint.resolveBy)}.`,
      `Open it: ${env.NEXT_PUBLIC_APP_URL}/admin/complaints`,
    ],
    {
      kind: "staff",
      why: "You got this email because you are our grievance officer.",
      action: { label: "Open the complaints", url: `${env.NEXT_PUBLIC_APP_URL}/admin/complaints` },
    },
  );
}

/**
 * Answers and copies that could not be sent at the time. Answers go first, then copies to people with an
 * account. An unproven address is tried once more within a day, and then left alone. The first retry comes
 * within the 24 hours in which Resend sends a message with the same key only once.
 */
export async function mailUnsent(now: Date, until: Until = Infinity): Promise<number> {
  const answers = await db.complaint.findMany({
    where: { status: "CLOSED", answerSentAt: null },
    orderBy: { closedAt: "asc" },
    take: RETRY_BATCH,
  });
  const copies = await db.complaint.findMany({
    where: {
      status: { in: [...WAITING] },
      copySentAt: null,
      OR: [
        { userId: { not: null } },
        { createdAt: { gt: new Date(now.getTime() - UNPROVEN_FOR_MS) } },
      ],
    },
    orderBy: [{ userId: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
    take: RETRY_BATCH - answers.length,
  });
  let sent = 0;
  for (const complaint of answers) if (!timeIsUp(until) && (await mailAnswer(complaint, now))) sent += 1;
  for (const complaint of copies) if (!timeIsUp(until) && (await mailCopy(complaint, now))) sent += 1;
  return sent;
}
