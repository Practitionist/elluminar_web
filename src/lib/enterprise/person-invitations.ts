import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { InvitationStatus, SeatStatus } from "@/generated/prisma/enums";

type Tx = Prisma.TransactionClient;

/**
 * The addresses one organization has known an account by: today's, and each it was invited or seated
 * under. One that belongs to another account by now is that person's and is left out.
 */
async function addressesOf(tx: Tx, organizationId: string, userId: string): Promise<string[]> {
  const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
  const invitations = await tx.invitation.findMany({
    where: { organizationId, OR: [{ movedToUserId: userId }, { acceptedById: userId }] },
    select: { email: true },
  });
  const seats = await tx.licenseSeat.findMany({
    where: { organizationId, userId, inviteEmail: { not: null } },
    select: { inviteEmail: true },
  });
  const all = [
    ...new Set([user.email, ...invitations.map((i) => i.email), ...seats.map((s) => s.inviteEmail!)]),
  ];
  const others = await tx.user.findMany({
    where: { email: { in: all }, id: { not: userId } },
    select: { email: true },
  });
  const taken = new Set(others.map((o) => o.email));
  return all.filter((email) => !taken.has(email));
}

/**
 * Closes every other invitation as a learner that this organization has open for a person, under any
 * address it knew them by. Otherwise somebody removed later could come back through an old one.
 */
export async function closeInvitationsOf(
  tx: Tx,
  person: { organizationId: string; userId: string },
  to: Extract<InvitationStatus, "CANCELLED" | "DECLINED">,
  from: InvitationStatus[] = ["PENDING"],
): Promise<void> {
  const { organizationId, userId } = person;
  const emails = await addressesOf(tx, organizationId, userId);
  await tx.invitation.updateMany({
    where: {
      organizationId,
      role: "ORG_STUDENT",
      status: { in: from },
      OR: [{ movedToUserId: userId }, { email: { in: emails } }],
    },
    data: { status: to, ...(to === "DECLINED" ? { respondedAt: new Date() } : {}) },
  });
}

/** Closes what a seat that just ended was waiting for, unless another seat still waits for it. */
export async function closeInvitationsOfSeat(
  tx: Tx,
  organizationId: string,
  seat: { id: string; status: SeatStatus; inviteEmail: string | null; userId: string | null },
): Promise<void> {
  const emails = [
    ...(seat.userId ? await addressesOf(tx, organizationId, seat.userId) : []),
    ...(seat.inviteEmail ? [seat.inviteEmail] : []),
  ];
  const waiting = await tx.licenseSeat.count({
    where: {
      organizationId,
      status: "INVITED",
      id: { not: seat.id },
      OR: [{ inviteEmail: { in: emails } }, ...(seat.userId ? [{ userId: seat.userId }] : [])],
    },
  });
  if (waiting > 0) return;
  if (seat.userId) await closeInvitationsOf(tx, { organizationId, userId: seat.userId }, "CANCELLED");
  // Nobody took this one up, so the invitation that came with it ends whoever has the address.
  if (seat.status === "INVITED" && seat.inviteEmail) {
    await tx.invitation.updateMany({
      where: { organizationId, role: "ORG_STUDENT", status: "PENDING", email: seat.inviteEmail },
      data: { status: "CANCELLED" },
    });
  }
}

export const DECLINED_REASON =
  "Declined your invitation, so we did not write again. If they change their mind, an owner can send it again under People and invitations.";

/**
 * Which of these addresses an import must not write to, and why: those that declined. Someone already
 * in the organization needs no invitation, and one that is still open is not sent twice anyway.
 *
 * Stopping the reminders is not a refusal. Anyone who holds the email can press it, so it ends the
 * reminders and nothing else.
 */
export async function addressesNotToInvite(
  tx: Tx,
  organizationId: string,
  emails: string[],
): Promise<Map<string, string>> {
  const answers = await tx.invitation.findMany({
    where: {
      organizationId,
      role: "ORG_STUDENT",
      email: { in: emails },
      OR: [{ status: "DECLINED" }, { status: "PENDING", expiresAt: { gt: new Date() } }],
    },
    select: { email: true, status: true },
  });
  const declined = answers.filter((a) => a.status === "DECLINED").map((a) => a.email);
  if (declined.length === 0) return new Map();
  const members = await tx.user.findMany({
    where: { email: { in: declined }, memberships: { some: { organizationId, status: "ACTIVE" } } },
    select: { email: true },
  });
  const needsNone = new Set(
    [...members, ...answers.filter((a) => a.status === "PENDING")].map((a) => a.email),
  );
  return new Map(
    declined.filter((email) => !needsNone.has(email)).map((email) => [email, DECLINED_REASON]),
  );
}
