import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { NotificationCategory } from "@/generated/prisma/enums";
import { db } from "@/lib/db";

/** A little under a day, so a schedule that drifts still reminds daily and a repeated run does not. */
const REMINDER_GAP_MS = 20 * 3_600_000;

type StaffNotice = { category: NotificationCategory; title: string; body: string; actionUrl: string };

/** Tells every platform admin once, in the transaction of the event it is about. */
export async function notifyStaff(
  tx: Pick<Prisma.TransactionClient, "user" | "notification">,
  notice: StaffNotice,
) {
  const staff = await tx.user.findMany({
    where: { role: "ADMIN", erasedAt: null },
    select: { id: true },
  });
  await tx.notification.createMany({ data: staff.map(({ id }) => ({ userId: id, ...notice })) });
}

/** Tells every platform admin, at most once a day (or per `gapMs`) per title. Returns how many were told. */
export async function notifyStaffDaily(
  notice: StaffNotice,
  now = new Date(),
  gapMs = REMINDER_GAP_MS,
): Promise<number> {
  const staff = await db.user.findMany({
    where: {
      role: "ADMIN",
      erasedAt: null,
      notifications: {
        none: {
          title: notice.title,
          createdAt: { gt: new Date(now.getTime() - gapMs) },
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
