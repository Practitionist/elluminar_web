"use server";

import { revalidatePath } from "next/cache";

import type { Prisma } from "@/generated/prisma/client";
import type { SocialLinkKind } from "@/generated/prisma/enums";
import {
  acceptOrgInvitation,
  type AcceptInvitationResult,
  declineOrgInvitation,
  invitationQuotaAllows,
  INVITATIONS_PER_DAY,
  createOrganizationWithOwner,
  createOrgInvitation,
  sendInvitationEmail,
} from "@/lib/auth/organizations";
import { writeAudit } from "@/lib/audit";
import { invitableRoles, roleMay } from "@/lib/auth/permissions";
import { isPlatformAdmin } from "@/lib/auth/roles";
import { accountStatusFor } from "@/lib/auth/tenant-access";
import { chatsChanged } from "@/lib/chat/sync";
import { db } from "@/lib/db";
import { lockLicenses } from "@/lib/enterprise/fanout";
import { activateLicenseIfPaid } from "@/lib/enterprise/license-funding";
import { activateSeatsOnLicense } from "@/lib/enterprise/roster";
import { differs, lockOrganization, noteChange } from "@/lib/moderation";
import {
  ActionError,
  adminActionClient,
  authActionClient,
  rateLimit,
  tenantActionClient,
} from "@/lib/safe-action";
import {
  acceptInvitationSchema,
  createCreatorApplicationSchema,
  inviteMemberSchema,
  reviewTenantSchema,
  updateTenantSettingsSchema,
} from "@/lib/validation/tenant";

const ORG_LIMIT_MESSAGE = "You already own the maximum number of organisations.";

/** Creator application: an APPLIED STUDIO organization owned by the caller. */
export const applyAsCreator = authActionClient
  .use(rateLimit("tenant-application"))
  .inputSchema(createCreatorApplicationSchema)
  .action(async ({ parsedInput, ctx }) => {
    const created = await createOrganizationWithOwner({
      ownerId: ctx.session.user.id,
      ownerIsPlatformAdmin: isPlatformAdmin(ctx.session.user.role),
      slug: parsedInput.slug,
      displayName: parsedInput.name,
      type: "STUDIO",
      status: "APPLIED",
      about: parsedInput.about,
      supportEmail: parsedInput.supportEmail,
      audit: { action: "tenant.applied", actorKind: "USER" },
    });
    if (!created.ok) {
      throw new ActionError(
        created.reason === "slug-taken" ? "That handle is already taken." : ORG_LIMIT_MESSAGE,
      );
    }
    const tenant = created.organization;

    revalidatePath("/studio");
    return { tenantSlug: tenant.slug };
  });

const SOCIAL_KINDS = {
  website: "WEBSITE",
  youtube: "YOUTUBE",
  x: "X",
  linkedin: "LINKEDIN",
} as const satisfies Record<string, SocialLinkKind>;

export const updateTenantSettings = tenantActionClient("studio.edit")
  .inputSchema(updateTenantSettingsSchema)
  .action(async ({ parsedInput, ctx }) => {
    const organizationId = ctx.tenant.id;
    const socials = parsedInput.socials;
    await db.$transaction(async (tx) => {
      // Read under the lock: another save may have finished just before this one.
      await lockOrganization(tx, organizationId);
      const before = await tx.organization.findUniqueOrThrow({
        where: { id: organizationId },
        select: { displayName: true },
      });
      await tx.organization.update({
        where: { id: organizationId },
        data: {
          displayName: parsedInput.displayName,
          about: parsedInput.about || undefined,
          supportEmail: parsedInput.supportEmail || null,
        },
      });
      await noteChange(tx, {
        organizationId,
        actorId: ctx.session.user.id,
        item: null,
        kinds: differs(before.displayName, parsedInput.displayName) ? ["ORGANIZATION_NAME"] : [],
      });
      if (socials) {
        // The form owns these four kinds: a blank value removes the link.
        await tx.orgSocialLink.deleteMany({
          where: { organizationId, kind: { in: Object.values(SOCIAL_KINDS) } },
        });
        const links = (Object.keys(SOCIAL_KINDS) as (keyof typeof SOCIAL_KINDS)[])
          .filter((key) => socials[key])
          .map((key) => ({ organizationId, kind: SOCIAL_KINDS[key], url: socials[key]! }));
        if (links.length > 0) await tx.orgSocialLink.createMany({ data: links });
      }
    });
    revalidatePath(`/studio/${ctx.tenant.slug}`);
    revalidatePath(`/c/${ctx.tenant.slug}`);
    return { ok: true };
  });

/** Studio team invitation: owners and admins invite, but only an owner invites an admin, and nobody an owner. */
export const inviteMember = tenantActionClient("team.invite")
  .use(rateLimit("member-invite", { perOrganization: true }))
  .inputSchema(inviteMemberSchema)
  .action(async ({ parsedInput, ctx }) => {
    const allowed = invitableRoles({
      membershipRole: ctx.membership?.role,
      isPlatformAdmin: isPlatformAdmin(ctx.session.user.role),
    });
    if (!allowed.includes(parsedInput.role)) throw new ActionError("Only an owner can invite an admin.");
    const withinQuota = await invitationQuotaAllows({
      organizationId: ctx.tenant.id,
      inviterId: ctx.session.user.id,
      count: 1,
    });
    if (!withinQuota) {
      throw new ActionError(
        `An organisation can send ${INVITATIONS_PER_DAY} invitations in 24 hours. Try again tomorrow.`,
      );
    }
    const invited = await createOrgInvitation({
      organizationId: ctx.tenant.id,
      email: parsedInput.email,
      role: parsedInput.role,
      inviterId: ctx.session.user.id,
    });
    if (!invited.ok) {
      throw new ActionError(
        invited.reason === "already-member"
          ? "That person is already on the team."
          : "That email already has a pending invitation.",
      );
    }
    try {
      await sendInvitationEmail({
        to: parsedInput.email,
        token: invited.token,
        organizationName: ctx.tenant.displayName,
        inviterName: ctx.session.user.name,
      });
    } catch (err) {
      console.error("[invite-member] email", err);
      throw new ActionError("The invitation was saved but the email could not be sent.");
    }
    revalidatePath(`/studio/${ctx.tenant.slug}/members`);
    return { ok: true };
  });

const INVITATION_REFUSED: Record<
  Extract<AcceptInvitationResult, { ok: false }>["reason"],
  string
> = {
  invalid: "This invitation is invalid or has expired.",
  "wrong-recipient": "This invitation was sent to a different email address.",
  "already-member": "You are already a member of this organisation.",
  unverified: "Verify your email address before accepting this invitation.",
  "org-unavailable": "This organisation isn't accepting new members right now.",
  "notice-changed":
    "What this organisation can see has to be read first. Reload the page, read it and accept again.",
};

export const acceptInvitation = authActionClient
  .inputSchema(acceptInvitationSchema)
  .action(async ({ parsedInput, ctx }) => {
    const result = await acceptOrgInvitation({
      ...parsedInput,
      userId: ctx.session.user.id,
      userEmail: ctx.session.user.email,
    });
    if (!result.ok) throw new ActionError(INVITATION_REFUSED[result.reason]);
    // Creator teams author in the studio. In enterprise and university orgs, owners and
    // admins run the org portal; everyone else is a learner.
    const destination =
      result.organizationSells
        ? "/studio"
        : roleMay(result.role, "portal.view")
          ? `/org/${result.organizationSlug}`
          : "/learn/org";
    return { ok: true, destination };
  });

export const declineInvitation = authActionClient
  .inputSchema(acceptInvitationSchema)
  .action(async ({ parsedInput, ctx }) => {
    const result = await declineOrgInvitation({
      ...parsedInput,
      userId: ctx.session.user.id,
      userEmail: ctx.session.user.email,
    });
    if (!result.ok) throw new ActionError(INVITATION_REFUSED[result.reason]);
    return { ok: true };
  });

/** Contracts whose whole value arrived while the organization was suspended: they start now. */
async function startPaidContracts(
  tx: Prisma.TransactionClient,
  organizationId: string,
  staffUserId: string,
): Promise<string[]> {
  const waiting = await tx.license.findMany({
    where: { organizationId, status: "DRAFT", confirmedValueMinor: { not: null } },
    select: { id: true },
  });
  const ids = waiting.map((l) => l.id);
  await lockLicenses(tx, ids);
  const started: string[] = [];
  for (const id of ids) {
    if (!(await activateLicenseIfPaid(tx, id))) continue;
    started.push(id);
    await writeAudit(tx, {
      actorId: staffUserId,
      actorKind: "ADMIN",
      organizationId,
      action: "license.activated_on_approval",
      entityType: "License",
      entityId: id,
      changes: [{ field: "status", before: "DRAFT", after: "ACTIVE" }],
    });
  }
  return started;
}

/**
 * Platform admin: approve or suspend one side of an organization. The account follows: it is open while a side
 * is approved, and suspended when none is left. An account that is switched off opens only by an approval.
 */
export const reviewTenant = adminActionClient
  .inputSchema(reviewTenantSchema)
  .action(async ({ parsedInput, ctx }) => {
    const tenant = await db.organization.findUnique({ where: { id: parsedInput.tenantId } });
    if (!tenant) throw new ActionError("Organisation not found.");

    const { side, decision } = parsedInput;
    const field = side === "sell" ? "sellStatus" : "buyStatus";
    if (tenant[field] === "NONE") {
      throw new ActionError(`This organisation doesn't ${side}.`);
    }
    const approved = decision === "APPROVED";
    const sides = { sellStatus: tenant.sellStatus, buyStatus: tenant.buyStatus };
    const switchedOff = tenant.status === "SUSPENDED" || tenant.status === "CLOSED";
    const status =
      switchedOff && !approved ? tenant.status : accountStatusFor({ ...sides, [field]: decision });
    const started = await db.$transaction(async (tx) => {
      const changed = await tx.organization.updateMany({
        where: { id: tenant.id, status: tenant.status, ...sides },
        data: {
          status,
          [field]: decision,
          ...(approved
            ? { approvedById: ctx.session.user.id, approvedAt: new Date() }
            : status !== "APPROVED" && { approvedById: null, approvedAt: null }),
        },
      });
      if (changed.count !== 1) {
        throw new ActionError("The organisation changed meanwhile. Reload and retry.");
      }
      await writeAudit(tx, {
        actorId: ctx.session.user.id,
        actorKind: "ADMIN",
        organizationId: tenant.id,
        action: `tenant.${decision.toLowerCase()}`,
        entityType: "Organization",
        entityId: tenant.id,
        changes: [
          { field, before: tenant[field], after: decision },
          ...(status === tenant.status ? [] : [{ field: "status", before: tenant.status, after: status }]),
        ],
      });
      return approved && side === "buy" ? await startPaidContracts(tx, tenant.id, ctx.session.user.id) : [];
    });
    chatsChanged({ all: true });
    for (const licenseId of started) {
      await activateSeatsOnLicense(licenseId).catch((err: unknown) =>
        console.error("[tenant] seat activation", err),
      );
    }

    revalidatePath("/admin/tenants");
    revalidatePath(`/studio/${tenant.slug}`);
    revalidatePath(`/c/${tenant.slug}`);
    return { ok: true };
  });
