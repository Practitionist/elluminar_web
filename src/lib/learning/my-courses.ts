import { db } from "@/lib/db";
import { isGrantLive } from "@/lib/learning/enrollment";

type Grant = Parameters<typeof isGrantLive>[0];

/**
 * A person's enrolments for their own lists: what is open today first, then what ended, each with the newest access first.
 * One whose access has not started yet, or that never had any, is left out.
 */
export function byNewestAccess<T extends { grants: Grant[] }>(enrollments: T[], now = new Date()) {
  return enrollments
    .flatMap((enrollment) => {
      const started = enrollment.grants.filter((g) => g.startsAt <= now);
      if (started.length === 0) return [];
      const live = started.filter((g) => isGrantLive(g, now));
      const since = Math.max(...(live.length ? live : started).map((g) => g.startsAt.getTime()));
      return [{ enrollment, live: live.length > 0, since }];
    })
    .sort((a, b) => Number(b.live) - Number(a.live) || b.since - a.since);
}

/** Every course the person has or had. */
export async function listMyCourses(userId: string) {
  const enrollments = await db.enrollment.findMany({
    where: { userId },
    include: {
      grants: { select: { startsAt: true, expiresAt: true, revokedAt: true } },
      course: { include: { product: true, organization: { select: { slug: true, displayName: true } } } },
      cohort: true,
    },
  });
  return byNewestAccess(enrollments);
}
