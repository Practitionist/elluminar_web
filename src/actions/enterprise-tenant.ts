"use server";

import { revalidatePath } from "next/cache";

import {
  createOrganizationWithOwner,
  createOrgInvitation,
  sendInvitationEmail,
} from "@/lib/auth/organizations";
import { isPlatformAdmin } from "@/lib/auth/roles";
import { db } from "@/lib/db";
import { ActionError, adminActionClient, authActionClient, rateLimit } from "@/lib/safe-action";
import {
  adminCreateEnterpriseTenantSchema,
  applyAsOrganizationSchema,
} from "@/lib/validation/enterprise";

/**
 * Sales-led motion: a platform admin creates a pre-APPROVED enterprise or
 * university organization (owning it for CS access) and invites the primary
 * org admin as OWNER.
 */
export const adminCreateEnterpriseTenant = adminActionClient
  .inputSchema(adminCreateEnterpriseTenantSchema)
  .action(async ({ parsedInput, ctx }) => {
    const created = await createOrganizationWithOwner({
      ownerId: ctx.session.user.id,
      ownerIsPlatformAdmin: true,
      slug: parsedInput.slug,
      displayName: parsedInput.name,
      type: parsedInput.type,
      status: "APPROVED",
      about: parsedInput.about,
      approvedById: ctx.session.user.id,
    });
    if (!created.ok) throw new ActionError("That slug is already taken.");
    const tenant = created.organization;

    const invited = await createOrgInvitation({
      organizationId: tenant.id,
      email: parsedInput.primaryAdminEmail,
      role: "OWNER",
      inviterId: ctx.session.user.id,
    });

    await db.auditLog.create({
      data: {
        actorUserId: ctx.session.user.id,
        actorKind: "ADMIN",
        organizationId: tenant.id,
        action: "tenant.enterprise.created",
        entityType: "Organization",
        entityId: tenant.id,
        changes: {
          create: [
            { field: "type", after: parsedInput.type },
            { field: "primaryAdminEmail", after: parsedInput.primaryAdminEmail },
          ],
        },
      },
    });

    if (invited.ok) {
      try {
        await sendInvitationEmail({
          to: parsedInput.primaryAdminEmail,
          token: invited.token,
          organizationName: parsedInput.name,
          inviterName: ctx.session.user.name,
        });
      } catch (err) {
        console.error("[enterprise-tenant] invitation email", err);
      }
    }

    revalidatePath("/admin/tenants");
    return { tenantSlug: tenant.slug };
  });

/**
 * Self-serve motion: typed application (Creator / Company / University), an
 * APPLIED organization owned by the caller. Admin approval unlocks the portal.
 */
export const applyAsOrganization = authActionClient
  .use(rateLimit("tenant-application"))
  .inputSchema(applyAsOrganizationSchema)
  .action(async ({ parsedInput, ctx }) => {
    const created = await createOrganizationWithOwner({
      ownerId: ctx.session.user.id,
      ownerIsPlatformAdmin: isPlatformAdmin(ctx.session.user.role),
      slug: parsedInput.slug,
      displayName: parsedInput.name,
      type: parsedInput.type,
      status: "APPLIED",
      about: parsedInput.about,
      supportEmail: parsedInput.supportEmail,
    });
    if (!created.ok) {
      throw new ActionError(
        created.reason === "slug-taken"
          ? "That handle is already taken."
          : "You already own the maximum number of organisations.",
      );
    }
    const tenant = created.organization;

    await db.auditLog.create({
      data: {
        actorUserId: ctx.session.user.id,
        actorKind: "USER",
        organizationId: tenant.id,
        action: "tenant.applied",
        entityType: "Organization",
        entityId: tenant.id,
        changes: { create: [{ field: "type", after: parsedInput.type }] },
      },
    });

    revalidatePath("/studio");
    return { tenantSlug: tenant.slug, type: parsedInput.type };
  });
