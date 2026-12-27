import "server-only";

import { mailUnsent } from "@/lib/complaints/mail";
import { db } from "@/lib/db";
import { keptSince } from "@/lib/retention";
import type { Until } from "@/lib/timed-steps";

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

/** Sends the mail that could not go out. What waits is in the daily notice to staff (`src/lib/staff-work.ts`). */
export async function followUpComplaints(now: Date, until?: Until) {
  return { complaintMailSent: await mailUnsent(now, until) };
}
