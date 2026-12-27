import "server-only";

import { randomBytes } from "node:crypto";

import type { Prisma } from "@/generated/prisma/client";
import type { ActorKind, MemberStatus, OrganizationRole } from "@/generated/prisma/enums";
import { writeAudit } from "@/lib/audit";
import {
  hashInvitationToken,
  INVITATION_RESEND_COOLDOWN_MS,
  INVITATION_RESENT_ACTION,
  invitationTtlMs,
  invitationQuotaAllows,
  INVITATIONS_PER_DAY,
} from "@/lib/auth/organizations";
import { chatsChanged } from "@/lib/chat/sync";
import { db } from "@/lib/db";
import { recordDepartures } from "@/lib/enterprise/departures";
import { closeInvitationsOf } from "@/lib/enterprise/person-invitations";
import { revokeSeatCore } from "@/lib/enterprise/roster";
import { isUniqueViolationOn } from "@/lib/prisma-error";

/** A refusal whose message is meant for the owner managing the team. */
export class MemberError extends Error {}

type Actor = { userId: string; kind: ActorKind };

/**
 * Every change that can take an ORG_OWNER away runs behind this lock, so two owners removing each
 * other at the same moment take turns and the second one sees that it would be the last.
 */
async function lockOrganization(tx: Prisma.TransactionClient, organizationId: string) {
  await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${organizationId}::uuid FOR UPDATE`;
}

async function assertAnotherOwner(
  tx: Prisma.TransactionClient,
  organizationId: string,
  membershipId: string,
) {
  const others = await tx.membership.count({
    where: { organizationId, role: "ORG_OWNER", status: "ACTIVE", id: { not: membershipId } },
  });
  if (others === 0) {
    throw new MemberError(
      "An organisation needs at least one owner. Make someone else an owner first.",
    );
  }
}

/**
 * Ends a membership. In an enterprise or university the person's licence seats go with it: a seat
 * grants course access on its own, without looking at membership. Invitations they sent that are
 * still pending are cancelled too, so nobody joins on the word of someone who was removed, and so are
 * those to the person, so they cannot come back through an old one.
 *
 * The caller holds the organization's lock and has made sure that another owner is left. False when the membership changed
 * meanwhile.
 */
export async function endMembership(
  tx: Prisma.TransactionClient,
  member: {
    id: string;
    organizationId: string;
    userId: string;
    role: OrganizationRole;
    status: MemberStatus;
    user: { email: string };
  },
): Promise<false | { seatsRevoked: number; invitationsCancelled: number }> {
  const { id, organizationId, userId, role, status } = member;
  const removed = await tx.membership.updateMany({
    where: { id, organizationId, status, role },
    data: { status: "REMOVED" },
  });
  if (removed.count !== 1) return false;

  const seats = await tx.licenseSeat.findMany({
    where: {
      organizationId,
      status: { in: ["INVITED", "ACTIVATED"] },
      OR: [{ userId }, { userId: null, inviteEmail: member.user.email }],
    },
    select: { id: true },
  });
  for (const seat of seats) await revokeSeatCore(tx, organizationId, seat.id);
  await closeInvitationsOf(tx, { organizationId, userId }, "CANCELLED");
  await recordDepartures(tx, organizationId, userId);

  const invitations = await tx.invitation.updateMany({
    where: { organizationId, inviterId: userId, status: "PENDING" },
    data: { status: "CANCELLED" },
  });
  return { seatsRevoked: seats.length, invitationsCancelled: invitations.count };
}

export async function removeMember(input: {
  organizationId: string;
  membershipId: string;
  actor: Actor;
}) {
  const { organizationId, membershipId, actor } = input;
  await db.$transaction(async (tx) => {
    await lockOrganization(tx, organizationId);
    const member = await tx.membership.findFirst({
      where: { id: membershipId, organizationId, status: "ACTIVE" },
      select: {
        id: true,
        organizationId: true,
        userId: true,
        role: true,
        status: true,
        user: { select: { email: true } },
      },
    });
    if (!member) throw new MemberError("Member not found.");
    if (member.role === "ORG_OWNER") await assertAnotherOwner(tx, organizationId, membershipId);
    const ended = await endMembership(tx, member);
    if (!ended) throw new MemberError("The member changed meanwhile. Reload and retry.");

    await writeAudit(tx, {
      actorId: actor.userId,
      actorKind: actor.kind,
      organizationId,
      action: "member.removed",
      entityType: "Membership",
      entityId: membershipId,
      changes: [
        { field: "role", before: member.role },
        { field: "seatsRevoked", after: String(ended.seatsRevoked) },
        { field: "invitationsCancelled", after: String(ended.invitationsCancelled) },
      ],
    });
  });
  chatsChanged({ all: true });
}

export async function changeMemberRole(input: {
  organizationId: string;
  membershipId: string;
  role: OrganizationRole;
  actor: Actor;
}) {
  const { organizationId, membershipId, role, actor } = input;
  await db.$transaction(async (tx) => {
    await lockOrganization(tx, organizationId);
    const member = await tx.membership.findFirst({
      where: { id: membershipId, organizationId, status: "ACTIVE" },
      select: { role: true, userId: true },
    });
    if (!member) throw new MemberError("Member not found.");
    if (member.role === role) return;
    if (member.role === "ORG_OWNER") await assertAnotherOwner(tx, organizationId, membershipId);

    const changed = await tx.membership.updateMany({
      where: { id: membershipId, organizationId, status: "ACTIVE", role: member.role },
      data: { role },
    });
    if (changed.count !== 1)
      throw new MemberError("The member changed meanwhile. Reload and retry.");
    // Someone on the staff is in the organization without a seat, so they are shown as they are now.
    if (role !== "ORG_STUDENT") await recordDepartures(tx, organizationId, member.userId);
    await writeAudit(tx, {
      actorId: actor.userId,
      actorKind: actor.kind,
      organizationId,
      action: "member.role_changed",
      entityType: "Membership",
      entityId: membershipId,
      changes: [{ field: "role", before: member.role, after: role }],
    });
  });
  chatsChanged({ all: true });
}

export async function cancelInvitation(input: {
  organizationId: string;
  invitationId: string;
  actor: Actor;
}) {
  const { organizationId, invitationId, actor } = input;
  await db.$transaction(async (tx) => {
    const { count } = await tx.invitation.updateMany({
      where: { id: invitationId, organizationId, status: "PENDING" },
      data: { status: "CANCELLED" },
    });
    if (count !== 1) throw new MemberError("That invitation is no longer pending.");
    await writeAudit(tx, {
      actorId: actor.userId,
      actorKind: actor.kind,
      organizationId,
      action: "invitation.cancelled",
      entityType: "Invitation",
      entityId: invitationId,
      changes: [{ field: "status", before: "PENDING", after: "CANCELLED" }],
    });
  });
}

/**
 * Gives a pending (lapsed or not) or declined invitation a new link and a full lifetime, and returns the token
 * for the caller to mail. The old link stops working: only one hash is stored. It is one more email
 * to someone outside the organization, so it counts toward the daily cap like a new invitation.
 */
export async function renewInvitation(input: {
  organizationId: string;
  invitationId: string;
  actor: Actor;
}): Promise<{ email: string; token: string }> {
  const { organizationId, invitationId, actor } = input;
  if (!(await invitationQuotaAllows({ organizationId, inviterId: actor.userId, count: 1 }))) {
    throw new MemberError(
      `An organisation can send ${INVITATIONS_PER_DAY} invitations in 24 hours. Try again tomorrow.`,
    );
  }
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  return db.$transaction(async (tx) => {
    const invitation = await tx.invitation.findFirst({
      where: { id: invitationId, organizationId },
      select: { role: true, email: true, status: true },
    });
    if (!invitation || !["PENDING", "DECLINED"].includes(invitation.status)) {
      throw new MemberError("That invitation is no longer pending.");
    }
    const { role, email, status } = invitation;
    const { count } = await tx.invitation.updateMany({
      where: {
        id: invitationId,
        organizationId,
        role,
        status,
        updatedAt: { lt: new Date(now - INVITATION_RESEND_COOLDOWN_MS) },
      },
      data: {
        status: "PENDING",
        respondedAt: null,
        tokenHash: hashInvitationToken(token),
        expiresAt: new Date(now + invitationTtlMs(role)),
      },
    });
    if (count !== 1) {
      throw new MemberError(
        "That invitation is no longer pending, or was sent in the last few minutes.",
      );
    }
    await writeAudit(tx, {
      actorId: actor.userId,
      actorKind: actor.kind,
      organizationId,
      action: INVITATION_RESENT_ACTION,
      entityType: "Invitation",
      entityId: invitationId,
    });
    return { email, token };
  }).catch((err: unknown) => {
    // A declined one cannot reopen beside a newer invitation to the same address.
    if (isUniqueViolationOn(err, "organizationId", "email")) {
      throw new MemberError("That address already has a newer invitation.");
    }
    throw err;
  });
}
