import "server-only";

import * as Sentry from "@sentry/nextjs";

import { env } from "@/env";
import type { Complaint } from "@/generated/prisma/client";
import { BRAND } from "@/lib/brand";
import { COMPLAINT_KINDS } from "@/lib/complaints/kinds";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { formatIstDateTime } from "@/lib/ist";

/**
 * Email about complaints. The form is open to anyone, so an address on it may be somebody else's: what
 * goes to a typed address is counted, per address and in all, in the database, so the limit holds without
 * Redis. Over the limit the complaint is still recorded and its copy is on the screen; the email waits
 * for the daily job.
 */

/** Copies a day to an address that no account has proven. */
export const COPIES_PER_ADDRESS = 3;
/** Copies a day in all. Resend's free plan sends 100 emails a day, sign-up and receipts among them. */
export const COPIES_PER_DAY = 20;
/** Unsent mail the daily job tries in one run. */
const RETRY_BATCH = 10;
const SEND_TIMEOUT_MS = 10_000;

export const complaintsUrl = () => `${env.NEXT_PUBLIC_APP_URL}/complaints`;

type Recorded = Pick<
  Complaint,
  "number" | "kind" | "name" | "email" | "reference" | "text" | "createdAt" | "acknowledgeBy" | "resolveBy"
>;

/** The complaint exactly as it was recorded. The person gets it by email, and on the screen at once. */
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
async function deliver(key: string, to: string, subject: string, lines: string[]): Promise<boolean> {
  try {
    await sendEmail({ to, subject, text: lines.join("\n\n") }, { key, timeoutMs: SEND_TIMEOUT_MS });
    return true;
  } catch (err) {
    console.error("[complaint mail]", key);
    Sentry.captureException(err, { tags: { area: "complaints" } });
    return false;
  }
}

async function mayMailCopy(complaint: Complaint, now: Date): Promise<boolean> {
  const today = { copySentAt: { gte: new Date(new Date(now).setUTCHours(0, 0, 0, 0)) } };
  if ((await db.complaint.count({ where: today })) >= COPIES_PER_DAY) return false;
  if (complaint.userId) return true;
  const toAddress = await db.complaint.count({ where: { ...today, email: complaint.email } });
  return toAddress < COPIES_PER_ADDRESS;
}

export async function mailCopy(complaint: Complaint, now = new Date()): Promise<boolean> {
  if (!(await mayMailCopy(complaint, now))) return false;
  const sent = await deliver(
    `complaint-copy/${complaint.id}`,
    complaint.email,
    `Your complaint ${complaint.number} to ${BRAND.name}`,
    [
      `Hi ${complaint.name},`,
      `This is a copy of your complaint as we recorded it. Keep the number. You can see where it stands at ${complaintsUrl()}.`,
      complaintCopy(complaint),
      "If you did not send this, someone typed your address. You can ignore it.",
    ],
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
      `Hi ${complaint.name},`,
      `Our grievance officer has read your complaint ${complaint.number}. You get an answer by ${formatIstDateTime(complaint.resolveBy)}.`,
      `You can see where it stands at ${complaintsUrl()}.`,
    ],
  );

export async function mailAnswer(complaint: Complaint, now = new Date()): Promise<boolean> {
  const sent = await deliver(
    `complaint-answer/${complaint.id}`,
    complaint.email,
    `The answer to your complaint ${complaint.number}`,
    [
      `Hi ${complaint.name},`,
      complaint.answer ?? "",
      `This closes complaint ${complaint.number}. If it does not settle the matter, send a new complaint with this number at ${complaintsUrl()}, or call the National Consumer Helpline on 1915.`,
    ],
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
  if (!(await mayMailCopy(complaint, now))) return;
  const settings = await db.platformSettings.findUnique({
    where: { id: 1 },
    select: { grievanceEmail: true },
  });
  if (!settings?.grievanceEmail) return;
  await deliver(
    `complaint-urgent/${complaint.id}`,
    settings.grievanceEmail,
    `Urgent complaint ${complaint.number}: decide by ${formatIstDateTime(complaint.resolveBy)}`,
    [
      `A complaint asks for something to be taken down. The law gives us until ${formatIstDateTime(complaint.resolveBy)}.`,
      `Open it: ${env.NEXT_PUBLIC_APP_URL}/admin/complaints`,
    ],
  );
}

/** Copies and answers that could not be sent at the time. People with an account come first. */
export async function mailUnsent(now: Date): Promise<number> {
  const unsent = await db.complaint.findMany({
    where: {
      OR: [
        { status: "CLOSED", answerSentAt: null },
        { status: { in: ["OPEN", "ACKNOWLEDGED"] }, copySentAt: null },
      ],
    },
    orderBy: [{ userId: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
    take: RETRY_BATCH,
  });
  let sent = 0;
  for (const complaint of unsent) {
    const done =
      complaint.status === "CLOSED" ? await mailAnswer(complaint, now) : await mailCopy(complaint, now);
    if (done) sent += 1;
  }
  return sent;
}
