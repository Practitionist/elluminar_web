import "server-only";

import { MEMBER_INVITATION_TTL_MS } from "@/lib/auth/organizations";
import { APPROVED_BUYER } from "@/lib/auth/tenant-access";
import { db } from "@/lib/db";
import { istDay } from "@/lib/ist";
import { MAX_ORG_NAME, sanitizeName } from "@/lib/names";

/**
 * Learners' invitations to a college or company that deserve a reminder of this kind today. The day
 * is counted from the moment the invitation was sent, or sent again.
 *
 * Not one that was answered, cancelled or has lapsed; that has nothing to give any more (its seat
 * was ended, the licence is over); whose reader asked for no more reminders from this organization;
 * whose person is already in it; or that already had this reminder.
 */
export async function findWaitingInvitations(input: {
  kind: string;
  days: { from: number; to: number };
  /** The Indian day that today's email belongs to, and when it can be sent. */
  day: number;
  window: { dueAt: Date; usefulUntil: Date };
  now: Date;
  only?: { aboutId: string };
}) {
  const { kind, days, day, window, now, only } = input;
  const invitations = await db.invitation.findMany({
    where: {
      id: only?.aboutId,
      status: "PENDING",
      role: "ORG_STUDENT",
      expiresAt: { gt: now },
      organization: APPROVED_BUYER,
      // An attempt that failed may still have arrived, so it counts. One not tried yet does not.
      outboxEmails: { none: { kind, attempts: { gt: 0 }, aboutAt: { not: window.dueAt } } },
    },
    orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      organizationId: true,
      email: true,
      expiresAt: true,
      createdAt: true,
      movedToUserId: true,
      organization: { select: { displayName: true } },
    },
  });
  const due = invitations.filter(({ expiresAt, createdAt }) => {
    const sentAt = expiresAt.getTime() - MEMBER_INVITATION_TTL_MS;
    // One made while invitations lasted 72 hours seems sent before it existed. It gets no reminder.
    if (sentAt < createdAt.getTime() - 60_000) return false;
    const age = day - istDay(new Date(sentAt));
    return age >= days.from && age <= days.to;
  });
  if (due.length === 0) return [];

  const organizationId = { in: [...new Set(due.map((i) => i.organizationId))] };
  const emails = { in: [...new Set(due.map((i) => i.email))] };
  const live = { status: "ACTIVE" as const, endsAt: { gt: now } };
  const [seats, pools, stopped, people] = await Promise.all([
    db.licenseSeat.findMany({
      where: { organizationId, inviteEmail: emails, status: "INVITED", license: live },
      select: { organizationId: true, inviteEmail: true },
    }),
    db.license.findMany({
      where: { organizationId, kind: "CREDIT_POOL", ...live },
      select: { organizationId: true },
    }),
    db.invitation.findMany({
      where: { organizationId, email: emails, remindersStoppedAt: { not: null } },
      select: { organizationId: true, email: true },
    }),
    db.user.findMany({
      where: {
        OR: [{ email: emails }, { id: { in: due.flatMap((i) => i.movedToUserId ?? []) } }],
      },
      select: {
        id: true,
        email: true,
        banned: true,
        memberships: {
          where: { organizationId, status: { not: "REMOVED" } },
          select: { organizationId: true },
        },
      },
    }),
  ]);

  const key = (organization: string, email: string | null) => `${organization} ${email}`;
  const seated = new Set(seats.map((s) => key(s.organizationId, s.inviteEmail)));
  const pooled = new Set(pools.map((p) => p.organizationId));
  const silenced = new Set(stopped.map((i) => key(i.organizationId, i.email)));
  return due
    .filter((invitation) => {
      const { organizationId: org, email, movedToUserId } = invitation;
      if (silenced.has(key(org, email))) return false;
      if (!seated.has(key(org, email)) && !pooled.has(org)) return false;
      return !people.some(
        (person) =>
          (person.email === email && person.banned) ||
          ((person.email === email || person.id === movedToUserId) &&
            person.memberships.some((m) => m.organizationId === org)),
      );
    })
    .map(({ id, expiresAt, organization }) => ({
      id,
      expiresAt,
      organizationName: sanitizeName(organization.displayName, "An organisation", MAX_ORG_NAME),
    }));
}
