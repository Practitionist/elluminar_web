import "server-only";

import { createHash, randomBytes } from "node:crypto";

import { Prisma } from "@/generated/prisma/client";
import type { OrganizationRole, OrgSideStatus, OrgStatus, OrgType } from "@/generated/prisma/enums";
import { env } from "@/env";
import { type AuditEntry, writeAudit } from "@/lib/audit";
import { isSeller, sidesFor } from "@/lib/auth/tenant-access";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { publishedNotice, recordConsent } from "@/lib/consent";
import {
  hasOrganizationNotice,
  ORGANIZATION_NOTICE_BODY,
  ORGANIZATION_NOTICE_KEY,
} from "@/lib/consent/organization-notice";
import {
  isAcceptLinkFor,
  isOpenLinkFor,
  linkedInvitationId,
  openLinkToken,
} from "@/lib/enterprise/invitation-links";
import { closeInvitationsOf } from "@/lib/enterprise/person-invitations";
import { activateSeatsForUser } from "@/lib/enterprise/roster";
import { MAX_ORG_NAME, sanitizeName } from "@/lib/names";
import { isUuid } from "@/lib/route-params";

/** Organizations a non-staff user may own at once. */
export const OWNED_ORGANIZATION_LIMIT = 3;

/** An invitation that gives a role with powers. */
export const INVITATION_TTL_MS = 72 * 60 * 60 * 1000;
/** A learner's, long enough for the reminders on day 3 and day 10 (`src/lib/reminders.ts`). */
export const MEMBER_INVITATION_TTL_MS = 14 * 24 * 60 * 60 * 1000;

export const invitationTtlMs = (role: OrganizationRole) =>
  role === "ORG_STUDENT" ? MEMBER_INVITATION_TTL_MS : INVITATION_TTL_MS;

/**
 * Invitation emails one organization, and separately one person, may send in 24 hours. Counted from
 * the invitation rows and the audit rows of resends, so it holds when Redis (the per-action rate
 * limits) is off or down.
 */
export const INVITATIONS_PER_DAY = 1000;

/** An invitation is not mailed again within this time of being created or resent. */
export const INVITATION_RESEND_COOLDOWN_MS = 5 * 60 * 1000;

export type CreateOrganizationResult =
  | { ok: true; organization: { id: string; slug: string; sellStatus: OrgSideStatus } }
  | { ok: false; reason: "slug-taken" | "limit" };

/**
 * Creates an Organization, the creator's ORG_OWNER membership and the audit row in one transaction.
 * Non-staff creators are capped at `OWNED_ORGANIZATION_LIMIT` owned organizations.
 */
export async function createOrganizationWithOwner(input: {
  ownerId: string;
  ownerIsPlatformAdmin: boolean;
  slug: string;
  displayName: string;
  /** Also decides which side it gets. */
  type: OrgType;
  status: Extract<OrgStatus, "APPLIED" | "APPROVED">;
  about?: string | null;
  supportEmail?: string | null;
  approvedById?: string | null;
  audit: Pick<AuditEntry, "action" | "actorKind" | "changes">;
}): Promise<CreateOrganizationResult> {
  if (!input.ownerIsPlatformAdmin) {
    const owned = await db.membership.count({
      where: { userId: input.ownerId, role: "ORG_OWNER", status: "ACTIVE" },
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
          ...sidesFor(input.type, approved ? "APPROVED" : "PENDING"),
          about: input.about || null,
          supportEmail: input.supportEmail || null,
          approvedById: approved ? (input.approvedById ?? null) : null,
          approvedAt: approved ? new Date() : null,
          memberships: { create: { userId: input.ownerId, role: "ORG_OWNER" } },
        },
        select: { id: true, slug: true, sellStatus: true },
      });
      await writeAudit(tx, {
        ...input.audit,
        actorId: input.ownerId,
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
  role: OrganizationRole;
  inviterId: string;
}): Promise<CreateInvitationResult> {
  const email = input.email.trim().toLowerCase();
  const now = new Date();
  const member = await db.membership.findFirst({
    where: {
      organizationId: input.organizationId,
      status: "ACTIVE",
      user: { email },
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
        expiresAt: new Date(now.getTime() + invitationTtlMs(input.role)),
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
    db.auditLog.count({ where: { actorId: inviterId, ...resent } }),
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
    kind: "invitation",
    to: input.to,
    subject: `You're invited to join ${organizationName}`,
    text: `${inviterName} invited you to join ${organizationName}.\n\nAccept: ${inviteUrl}`,
    why: `You got this email because ${inviterName} entered this address in an invitation.`,
    action: { label: "Accept the invitation", url: inviteUrl },
  });
}

export type AcceptInvitationResult =
  | {
      ok: true;
      organizationId: string;
      organizationSlug: string;
      /** Its team works in the studio. */
      organizationSells: boolean;
      role: OrganizationRole;
    }
  | {
      ok: false;
      reason:
        | "invalid"
        | "wrong-recipient"
        | "already-member"
        | "unverified"
        | "org-unavailable"
        | "notice-changed";
    };

/** An organization in one of these states takes no new members. */
const CLOSED_ORG_STATUSES = ["SUSPENDED", "CLOSED"] satisfies OrgStatus[];

/**
 * The open invitation an emailed link is for, if this person may answer it. Two things are needed:
 * the link, and an account whose confirmed address is the invited one, or was when that account
 * changed its address (`movedToUserId`). The link goes only to the address the organization typed,
 * so an old address that belongs to someone else by now gives its former holder nothing. A link that the app made
 * (`waitingInvitationPath`) shows nothing about the mailbox, so it takes the invited address itself, as it is now.
 */
export async function openInvitation(input: { token: string; userId: string; userEmail: string }) {
  const linkedId = linkedInvitationId(input.token);
  const [invitation, user] = await Promise.all([
    db.invitation.findUnique({
      where: linkedId ? { id: linkedId } : { tokenHash: hashInvitationToken(input.token) },
      include: {
        organization: {
          select: { status: true, sellStatus: true, buyStatus: true, slug: true, displayName: true },
        },
      },
    }),
    // Read from the row, not the (cookie-cached) session.
    db.user.findUnique({ where: { id: input.userId }, select: { email: true, emailVerified: true } }),
  ]);
  const madeInApp = !!linkedId && !!invitation && isOpenLinkFor(input.token, invitation);
  if (
    !invitation ||
    (linkedId && !madeInApp && !isAcceptLinkFor(input.token, invitation)) ||
    invitation.status !== "PENDING" ||
    invitation.expiresAt <= new Date()
  ) {
    return { ok: false as const, reason: "invalid" as const };
  }
  const movedAway = invitation.role === "ORG_STUDENT" && invitation.movedToUserId === input.userId;
  const address = madeInApp ? user?.email : input.userEmail;
  if (invitation.email.toLowerCase() !== address?.toLowerCase() && (madeInApp || !movedAway)) {
    return { ok: false as const, reason: "wrong-recipient" as const };
  }
  // The address is the whole proof of identity, so it must be verified.
  if (!user?.emailVerified) return { ok: false as const, reason: "unverified" as const };
  if ((CLOSED_ORG_STATUSES as OrgStatus[]).includes(invitation.organization.status)) {
    return { ok: false as const, reason: "org-unavailable" as const };
  }
  return { ok: true as const, invitation };
}

/**
 * The invitations a person can answer now: open, sent to the address their account has and has
 * confirmed, from an organization that takes members and that they are not in. One that waits for an
 * address they gave up is left out: that still takes the emailed link. Null without such an address.
 */
async function waitingWhere(userId: string): Promise<Prisma.InvitationWhereInput | null> {
  // From the row, as in `openInvitation`.
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { email: true, emailVerified: true },
  });
  if (!user?.emailVerified) return null;
  return {
    email: user.email.toLowerCase(),
    status: "PENDING",
    expiresAt: { gt: new Date() },
    organization: {
      status: { notIn: CLOSED_ORG_STATUSES },
      memberships: { none: { userId, status: { not: "REMOVED" } } },
    },
  };
}

/** A person's waiting invitations, the one that lapses first at the top. */
export async function waitingInvitations(userId: string) {
  const where = await waitingWhere(userId);
  if (!where) return [];
  return db.invitation.findMany({
    where,
    orderBy: { expiresAt: "asc" },
    select: {
      id: true,
      role: true,
      expiresAt: true,
      organization: { select: { displayName: true } },
    },
  });
}

/** The page of one of a person's waiting invitations, or null when it is not theirs or no longer open. */
export async function waitingInvitationPath(userId: string, id: string): Promise<string | null> {
  const where = isUuid(id) ? await waitingWhere(userId) : null;
  const invitation =
    where &&
    (await db.invitation.findFirst({ where: { ...where, id }, select: { id: true, tokenHash: true } }));
  return invitation && `/accept-invitation/${openLinkToken(invitation)}`;
}

/** The published notice to record an answer against, or null when none is needed or none was shown. */
async function noticeShown(organization: { buyStatus: OrgSideStatus }, key: string | undefined) {
  return hasOrganizationNotice(organization) && key === ORGANIZATION_NOTICE_KEY
    ? publishedNotice("ORGANIZATION_ACCESS", ORGANIZATION_NOTICE_BODY)
    : null;
}

/**
 * Accepts a PENDING, unexpired invitation (`openInvitation` says whose): it flips PENDING → ACCEPTED
 * (compare-and-swap, which also requires the organization to still be open and the link not to have
 * been replaced) and the membership is created, or a REMOVED one restored, in the same transaction.
 * For a college or company the record of the notice the person was shown commits with them.
 */
export async function acceptOrgInvitation(input: {
  token: string;
  userId: string;
  userEmail: string;
  /** `ORGANIZATION_NOTICE_KEY` of the page the person answered on. */
  notice?: string;
}): Promise<AcceptInvitationResult> {
  const opened = await openInvitation(input);
  if (!opened.ok) return opened;
  const { invitation } = opened;
  const notice = await noticeShown(invitation.organization, input.notice);
  if (!notice && hasOrganizationNotice(invitation.organization)) {
    return { ok: false, reason: "notice-changed" };
  }
  const now = new Date();

  const result = await db.$transaction(async (tx): Promise<AcceptInvitationResult> => {
    const claimed = await tx.invitation.updateMany({
      where: {
        id: invitation.id,
        tokenHash: invitation.tokenHash,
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
        data: { status: "ACTIVE", role: invitation.role, leftName: null, leftEmail: null },
      });
      if (restored.count !== 1) {
        // Undo the claim: the caller already belongs (or is suspended) here.
        throw new AlreadyMemberError();
      }
    }
    await closeInvitationsOf(
      tx,
      { organizationId: invitation.organizationId, userId: input.userId },
      "CANCELLED",
      ["PENDING", "DECLINED"],
    );
    if (notice) {
      await recordConsent(tx, {
        userId: input.userId,
        purpose: "ORGANIZATION_ACCESS",
        noticeVersionId: notice.id,
        decision: "GRANTED",
        organizationId: invitation.organizationId,
      });
    }
    return {
      ok: true,
      organizationId: invitation.organizationId,
      organizationSlug: invitation.organization.slug,
      organizationSells: isSeller(invitation.organization),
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

/**
 * Turns an invitation down. Its seat stays reserved until the organization ends it, as for one that
 * was cancelled, so a second import of the same roster does not write to the person again.
 */
export async function declineOrgInvitation(input: {
  token: string;
  userId: string;
  userEmail: string;
  notice?: string;
}): Promise<{ ok: true } | Extract<AcceptInvitationResult, { ok: false }>> {
  const opened = await openInvitation(input);
  if (!opened.ok) return opened;
  const { invitation } = opened;
  const notice = await noticeShown(invitation.organization, input.notice);
  return db.$transaction(async (tx) => {
    const { count } = await tx.invitation.updateMany({
      where: { id: invitation.id, tokenHash: invitation.tokenHash, status: "PENDING" },
      data: { status: "DECLINED", respondedAt: new Date() },
    });
    if (count !== 1) return { ok: false as const, reason: "invalid" as const };
    if (invitation.role === "ORG_STUDENT") {
      await closeInvitationsOf(
        tx,
        { organizationId: invitation.organizationId, userId: input.userId },
        "DECLINED",
      );
    }
    if (notice) {
      await recordConsent(tx, {
        userId: input.userId,
        purpose: "ORGANIZATION_ACCESS",
        noticeVersionId: notice.id,
        decision: "DECLINED",
        organizationId: invitation.organizationId,
      });
    }
    return { ok: true as const };
  });
}

/**
 * Invitations still waiting for the address an account has just given up. They keep the address the
 * organization typed, which is all it sees, and note the account, so that the link in that mailbox
 * works for it too. Only for an address the account had confirmed, and only an invitation as a
 * learner: one that gives a role with powers stays with the address it was sent to.
 */
export async function keepInvitationsAfterEmailChange(userId: string, oldEmail: string) {
  await db.invitation.updateMany({
    where: { email: oldEmail.toLowerCase(), role: "ORG_STUDENT", status: "PENDING" },
    data: { movedToUserId: userId },
  });
}

/** Ends the reminders about an invitation. Whoever holds the link may do it, without signing in. */
export async function stopInvitationReminders(invitationId: string) {
  await db.invitation.updateMany({
    where: { id: invitationId, remindersStoppedAt: null },
    data: { remindersStoppedAt: new Date() },
  });
}
