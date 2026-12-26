import "server-only";

import type { NotificationCategory } from "@/generated/prisma/enums";
import { db } from "@/lib/db";

/** A little under a day, so a schedule that drifts still reminds daily and a repeated run does not. */
const REMINDER_GAP_MS = 20 * 3_600_000;

/** Tells every platform admin, at most once a day per title. Returns how many were told. */
export async function notifyStaffDaily(
  notice: { category: NotificationCategory; title: string; body: string; actionUrl: string },
  now = new Date(),
): Promise<number> {
  const staff = await db.user.findMany({
    where: {
      role: "ADMIN",
      erasedAt: null,
      notifications: {
        none: {
          title: notice.title,
          createdAt: { gt: new Date(now.getTime() - REMINDER_GAP_MS) },
        },
      },
    },
    select: { id: true },
  });
  const { count } = await db.notification.createMany({
    data: staff.map(({ id }) => ({ userId: id, ...notice })),
  });
  return count;
}
