import "server-only";

import { createHash, randomBytes } from "node:crypto";

import { Prisma } from "@/generated/prisma/client";
import type { MemberRole, OrgStatus, OrgType } from "@/generated/prisma/enums";
import { env } from "@/env";
import { type AuditEntry, writeAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { activateSeatsForUser } from "@/lib/enterprise/roster";
import { MAX_ORG_NAME, sanitizeName } from "@/lib/names";

/** Organizations a non-staff user may own at once. */
export const OWNED_ORGANIZATION_LIMIT = 3;

export const INVITATION_TTL_MS = 72 * 60 * 60 * 1000;

/**
 * Invitation emails one organization, and separately one person, may send in 24 hours. Counted from
 * the invitation rows and the audit rows of resends, so it holds when Redis (the per-action rate
 * limits) is off or down.
 */
export const INVITATIONS_PER_DAY = 1000;

/** An invitation is not mailed again within this time of being created or resent. */
export const INVITATION_RESEND_COOLDOWN_MS = 5 * 60 * 1000;

export type CreateOrganizationResult =
  | { ok: true; organization: { id: string; slug: string } }
  | { ok: false; reason: "slug-taken" | "limit" };

/**
 * Creates an Organization, the creator's OWNER membership and the audit row in one transaction.
 * Non-staff creators are capped at `OWNED_ORGANIZATION_LIMIT` owned organizations.
 */
export async function createOrganizationWithOwner(input: {
  ownerId: string;
  ownerIsPlatformAdmin: boolean;
  slug: string;
  displayName: string;
  type: OrgType;
  status: OrgStatus;
  about?: string | null;
  supportEmail?: string | null;
  approvedById?: string | null;
  audit: Pick<AuditEntry, "action" | "actorKind" | "changes">;
}): Promise<CreateOrganizationResult> {
  if (!input.ownerIsPlatformAdmin) {
    const owned = await db.membership.count({
      where: { userId: input.ownerId, role: "OWNER", status: "ACTIVE" },
    });
    if (owned >= OWNED_ORGANIZATION_LIMIT) return { ok: false, reason: "limit" };
  }
  const approved = input.status === "APPROVED";
  try {
    const organization = await db.$transaction(async (tx) => {
      const created = await tx.organization.create({
        data: {
          slug: input.slug,
          displayName: input.displayName,
          type: input.type,
          status: input.status,
          about: input.about || null,
          supportEmail: input.supportEmail || null,
          approvedById: approved ? (input.approvedById ?? null) : null,
          approvedAt: approved ? new Date() : null,
          memberships: { create: { userId: input.ownerId, role: "OWNER" } },
        },
        select: { id: true, slug: true },
      });
      await writeAudit(tx, {
        ...input.audit,
        actorUserId: input.ownerId,
        organizationId: created.id,
        entityType: "Organization",
        entityId: created.id,
      });
      return created;
    });
    return { ok: true, organization };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return { ok: false, reason: "slug-taken" };
    }
    throw err;
  }
}

export function hashInvitationToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export type CreateInvitationResult =
  | { ok: true; token: string; invitationId: string }
  | { ok: false; reason: "already-member" | "already-invited" };

/**
 * Records a PENDING invitation; only the token's SHA-256 is stored. The caller
 * emails the returned token with `sendInvitationEmail` after this resolves.
 */
export async function createOrgInvitation(input: {
  organizationId: string;
  email: string;
  role: MemberRole;
  inviterId: string;
}): Promise<CreateInvitationResult> {
  const email = input.email.trim().toLowerCase();
  const now = new Date();
  const member = await db.membership.findFirst({
    where: {
      organizationId: input.organizationId,
      status: "ACTIVE",
      user: { email: { equals: email, mode: "insensitive" } },
    },
    select: { id: true },
  });
  if (member) return { ok: false, reason: "already-member" };

  // A lapsed PENDING row is closed so it never reads as live.
  await db.invitation.updateMany({
    where: {
      organizationId: input.organizationId,
      email,
      status: "PENDING",
      expiresAt: { lte: now },
    },
    data: { status: "EXPIRED" },
  });
  const pending = await db.invitation.findFirst({
    where: { organizationId: input.organizationId, email, status: "PENDING" },
    select: { id: true },
  });
  if (pending) return { ok: false, reason: "already-invited" };

  const token = randomBytes(32).toString("base64url");
  try {
    const invitation = await db.invitation.create({
      data: {
        organizationId: input.organizationId,
        email,
        role: input.role,
        tokenHash: hashInvitationToken(token),
        expiresAt: new Date(now.getTime() + INVITATION_TTL_MS),
        inviterId: input.inviterId,
      },
      select: { id: true },
    });
    return { ok: true, token, invitationId: invitation.id };
  } catch (err) {
    // A concurrent invite to the same email won the one-PENDING-per-email
    // unique (`invitations_pending_per_org_email_key`) between the check and here.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return { ok: false, reason: "already-invited" };
    }
    throw err;
  }
}

/** Audit action of a resend. The daily cap counts these rows, so every resend must write one. */
export const INVITATION_RESENT_ACTION = "invitation.resent";

/** Whether `count` more emails fit under `INVITATIONS_PER_DAY` for this organization and inviter. */
export async function invitationQuotaAllows(input: {
  organizationId: string;
  inviterId: string;
  count: number;
}): Promise<boolean> {
  const { organizationId, inviterId } = input;
  const createdAt = { gt: new Date(Date.now() - 24 * 60 * 60 * 1000) };
  const resent = { action: INVITATION_RESENT_ACTION, createdAt };
  const [createdByOrg, resentByOrg, createdByInviter, resentByInviter] = await Promise.all([
    db.invitation.count({ where: { organizationId, createdAt } }),
    db.auditLog.count({ where: { organizationId, ...resent } }),
    db.invitation.count({ where: { inviterId, createdAt } }),
    db.auditLog.count({ where: { actorUserId: inviterId, ...resent } }),
  ]);
  const sent = Math.max(createdByOrg + resentByOrg, createdByInviter + resentByInviter);
  return sent + input.count <= INVITATIONS_PER_DAY;
}

export async function sendInvitationEmail(input: {
  to: string;
  token: string;
  organizationName: string;
  inviterName: string;
}) {
  const inviteUrl = `${env.NEXT_PUBLIC_APP_URL}/accept-invitation/${input.token}`;
  // Both names are chosen by the sender and reach someone who does not know them.
  const organizationName = sanitizeName(input.organizationName, "an organisation", MAX_ORG_NAME);
  const inviterName = sanitizeName(input.inviterName, "Someone");
  await sendEmail({
    to: input.to,
    subject: `You're invited to join ${organizationName}`,
    text: `${inviterName} invited you to join ${organizationName}.\n\nAccept: ${inviteUrl}`,
  });
}

export type AcceptInvitationResult =
  | {
      ok: true;
      organizationId: string;
      organizationSlug: string;
      organizationType: OrgType;
      role: MemberRole;
    }
  | {
      ok: false;
      reason: "invalid" | "wrong-recipient" | "already-member" | "unverified" | "org-unavailable";
    };

/** An organization in one of these states takes no new members. */
const CLOSED_ORG_STATUSES = ["SUSPENDED", "CLOSED"] satisfies OrgStatus[];

/**
 * Accepts a PENDING, unexpired invitation addressed to the user's verified
 * email: the invitation flips PENDING → ACCEPTED (compare-and-swap, which also
 * requires the organization to still be open) and the membership is created,
 * or a REMOVED one restored, in the same transaction.
 */
export async function acceptOrgInvitation(input: {
  token: string;
  userId: string;
  userEmail: string;
}): Promise<AcceptInvitationResult> {
  const now = new Date();
  const [invitation, user] = await Promise.all([
    db.invitation.findUnique({
      where: { tokenHash: hashInvitationToken(input.token) },
      include: { organization: { select: { status: true, type: true, slug: true } } },
    }),
    // Read from the row, not the (cookie-cached) session.
    db.user.findUnique({ where: { id: input.userId }, select: { emailVerified: true } }),
  ]);
  if (!invitation || invitation.status !== "PENDING" || invitation.expiresAt <= now) {
    return { ok: false, reason: "invalid" };
  }
  if (invitation.email.toLowerCase() !== input.userEmail.toLowerCase()) {
    return { ok: false, reason: "wrong-recipient" };
  }
  // The email match is the whole proof of identity, so the address must be verified.
  if (!user?.emailVerified) return { ok: false, reason: "unverified" };
  if ((CLOSED_ORG_STATUSES as OrgStatus[]).includes(invitation.organization.status)) {
    return { ok: false, reason: "org-unavailable" };
  }

  const result = await db.$transaction(async (tx): Promise<AcceptInvitationResult> => {
    const claimed = await tx.invitation.updateMany({
      where: {
        id: invitation.id,
        status: "PENDING",
        expiresAt: { gt: now },
        organization: { status: { notIn: CLOSED_ORG_STATUSES } },
      },
      data: { status: "ACCEPTED", acceptedById: input.userId, respondedAt: now },
    });
    if (claimed.count !== 1) return { ok: false, reason: "invalid" };

    const existing = await tx.membership.findUnique({
      where: {
        organizationId_userId: { organizationId: invitation.organizationId, userId: input.userId },
      },
      select: { id: true, status: true },
    });
    if (!existing) {
      await tx.membership.create({
        data: {
          organizationId: invitation.organizationId,
          userId: input.userId,
          role: invitation.role,
        },
      });
    } else {
      const restored = await tx.membership.updateMany({
        where: { id: existing.id, status: "REMOVED" },
        data: { status: "ACTIVE", role: invitation.role },
      });
      if (restored.count !== 1) {
        // Undo the claim: the caller already belongs (or is suspended) here.
        throw new AlreadyMemberError();
      }
    }
    return {
      ok: true,
      organizationId: invitation.organizationId,
      organizationSlug: invitation.organization.slug,
      organizationType: invitation.organization.type,
      role: invitation.role,
    };
  }).catch((err: unknown) => {
    if (err instanceof AlreadyMemberError) return { ok: false as const, reason: "already-member" as const };
    throw err;
  });
  // Accepting is the consent a waiting seat needs. Best effort: `/learn` tries again.
  if (result.ok) {
    await activateSeatsForUser(input.userId, input.userEmail).catch((err: unknown) =>
      console.error("[seat activation after acceptance]", err),
    );
  }
  return result;
}

class AlreadyMemberError extends Error {}
