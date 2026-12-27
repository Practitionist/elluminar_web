import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { NotificationCategory } from "@/generated/prisma/enums";
import { BRAND } from "@/lib/brand";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import type { EmailContent } from "@/lib/email/layout";
import { isoDay, istDay } from "@/lib/ist";
import { notify, notifyOnce } from "@/lib/notices";
import { REACHABLE } from "@/lib/notices/choices";

/** A little under a day, so a schedule that drifts still reminds daily and a repeated run does not. */
const REMINDER_GAP_MS = 20 * 3_600_000;

type StaffNotice = { category: NotificationCategory; title: string; body: string; actionUrl: string };

/** Tells every platform admin once, in the transaction of the event it is about. */
export async function notifyStaff(
  tx: Prisma.TransactionClient,
  notice: StaffNotice,
) {
  const staff = await tx.user.findMany({
    where: { role: "ADMIN", ...REACHABLE },
    select: { id: true },
  });
  await notify(tx, staff.map(({ id }) => ({ userId: id, kind: "staff", ...notice })));
}

/** For whoever starts projects that were paid for: each waits for its first mentor. */
export const mentorWanted = (titles: string[]): StaffNotice => ({
  category: "MENTOR",
  title: "A project needs its first mentor",
  body: `${titles.map((title) => `“${title}”`).join(", ")}. The student waits for a mentor and a kickoff.`,
  actionUrl: "/admin/projects",
});

/**
 * Emails every platform admin now, for what cannot wait until somebody opens the app. Call it after the commit.
 * Returns how many were not reached: `sendEmail` has reported why.
 */
export async function emailStaff(message: {
  subject: string;
  text: string;
  key: string;
  action?: EmailContent["action"];
}) {
  const { key, ...mail } = message;
  const staff = await db.user.findMany({
    where: { role: "ADMIN", ...REACHABLE },
    select: { id: true, email: true },
  });
  const sent = await Promise.allSettled(
    staff.map(({ id, email }) =>
      sendEmail(
        { kind: "staff", to: email, ...mail, why: `You got this email because you are on the ${BRAND.name} staff.` },
        { key: `${key}/${id}`, timeoutMs: 10_000 },
      ),
    ),
  );
  const reached = sent.filter(
    (r) => r.status === "fulfilled" && r.value.id !== "held" && r.value.id !== "logged",
  );
  return { notReached: staff.length - reached.length };
}

/**
 * Tells every platform admin, at most once a day (or per `gapMs`) per `kind`, whatever the words are. The gap decides, and
 * the day in the key stops two runs at once. `kind` has only letters, digits, hyphens and colons. Returns how many were told.
 */
export async function notifyStaffDaily(
  kind: string,
  notice: StaffNotice,
  now = new Date(),
  gapMs = REMINDER_GAP_MS,
): Promise<number> {
  const staff = await db.user.findMany({
    where: {
      role: "ADMIN",
      ...REACHABLE,
      notifications: {
        none: {
          dedupeKey: { startsWith: `${kind}:` },
          createdAt: { gt: new Date(now.getTime() - gapMs) },
        },
      },
    },
    select: { id: true },
  });
  const dedupeKey = `${kind}:${isoDay(istDay(now))}`;
  return notifyOnce(staff.map(({ id }) => ({ userId: id, kind: "staff", ...notice, dedupeKey })));
}
