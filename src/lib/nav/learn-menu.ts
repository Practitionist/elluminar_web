import "server-only";

import { BUYER } from "@/lib/auth/tenant-access";
import { db } from "@/lib/db";
import { accessGrantingEnrollmentWhere } from "@/lib/learning/enrollment";

/**
 * Which menu entries of the learning area have something behind them for this person. Their pages stay open by
 * address either way.
 */
export async function learnMenuFacts(userId: string) {
  const [membership, program, thread] = await Promise.all([
    db.membership.findFirst({ where: { userId, status: "ACTIVE", organization: BUYER }, select: { id: true } }),
    db.programEnrollment.findFirst({ where: { userId }, select: { id: true } }),
    db.discussionThread.findFirst({
      where: {
        status: { not: "REMOVED" },
        course: { enrollments: { some: { userId, ...accessGrantingEnrollmentWhere() } } },
      },
      select: { id: true },
    }),
  ]);
  return {
    orgBenefits: membership !== null,
    // A program from an organization they have left is still theirs to read.
    programs: membership !== null || program !== null,
    community: thread !== null,
  };
}
