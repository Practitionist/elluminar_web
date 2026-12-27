import "server-only";

import { mailUnsent } from "@/lib/complaints/mail";
import { WAITING } from "@/lib/complaints/kinds";
import { db } from "@/lib/db";
import { notifyStaffDaily } from "@/lib/observability/staff-notice";
import { keptSince } from "@/lib/retention";

const DAY = 86_400_000;

/** Staff hear of an answer that is due this long before. */
const ANSWER_LEAD_DAYS = 7;

/** Deletes closed complaints past their time. */
export async function purgeComplaints(now: Date): Promise<number> {
  const { count } = await db.complaint.deleteMany({
    where: {
      OR: [
        { status: "CLOSED", closedAt: { lt: keptSince("complaints", now) } },
        { status: "SPAM", closedAt: { lt: keptSince("spamComplaints", now) } },
      ],
    },
  });
  return count;
}

/** Tells staff, once a day, which complaints wait for them, and sends the mail that could not go out. */
export async function followUpComplaints(now: Date) {
  const [unread, due, late] = await Promise.all([
    db.complaint.count({ where: { status: "OPEN" } }),
    db.complaint.count({
      where: {
        status: { in: [...WAITING] },
        resolveBy: { gte: now, lt: new Date(now.getTime() + ANSWER_LEAD_DAYS * DAY) },
      },
    }),
    db.complaint.count({
      where: {
        OR: [
          { status: "OPEN", acknowledgeBy: { lt: now } },
          { status: { in: [...WAITING] }, resolveBy: { lt: now } },
        ],
      },
    }),
  ]);
  const complaintStaffTold =
    unread + due + late === 0
      ? 0
      : await notifyStaffDaily(
          "complaints-waiting",
          {
            category: "COMPLAINT",
            title: "Complaints are waiting",
            body: `Not confirmed as read: ${unread}. Answer due within ${ANSWER_LEAD_DAYS} days: ${due}. Past a legal limit: ${late}.`,
            actionUrl: "/admin/complaints",
          },
          now,
        );
  return { complaintStaffTold, complaintMailSent: await mailUnsent(now) };
}
