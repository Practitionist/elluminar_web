"use server";

import { revalidatePath } from "next/cache";

import { sendInvitationEmail } from "@/lib/auth/organizations";
import {
  cancelInvitation as cancelInvitationCore,
  changeMemberRole as changeMemberRoleCore,
  MemberError,
  removeMember as removeMemberCore,
  renewInvitation,
} from "@/lib/auth/members";
import { ActionError, rateLimit, tenantActionClient } from "@/lib/safe-action";
import {
  changeMemberRoleSchema,
  invitationActionSchema,
  memberActionSchema,
} from "@/lib/validation/tenant";

/**
 * Team management for both surfaces (studio and org portal). Owners only: an admin who could
 * change roles could make themselves an owner. No tenant type is given because every type has a team.
 */
const ownerClient = tenantActionClient(["OWNER"]);
const approvedOwnerClient = tenantActionClient(["OWNER"], undefined, { requireApproved: true });

type OwnerCtx = {
  tenant: { id: string; slug: string };
  membership: unknown;
  session: { user: { id: string } };
};

function scope(ctx: OwnerCtx) {
  return {
    organizationId: ctx.tenant.id,
    actor: {
      userId: ctx.session.user.id,
      // Platform staff may act without belonging to the organization.
      kind: ctx.membership ? ("USER" as const) : ("ADMIN" as const),
    },
  };
}

async function surfaced<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (err) {
    throw err instanceof MemberError ? new ActionError(err.message) : err;
  }
}

function revalidateTeam(slug: string) {
  revalidatePath(`/studio/${slug}/members`);
  revalidatePath(`/org/${slug}/roster`);
}

export const removeMember = ownerClient
  .inputSchema(memberActionSchema)
  .action(async ({ parsedInput, ctx }) => {
    await surfaced(removeMemberCore({ ...scope(ctx), membershipId: parsedInput.membershipId }));
    revalidateTeam(ctx.tenant.slug);
    return { ok: true };
  });

export const changeMemberRole = ownerClient
  .inputSchema(changeMemberRoleSchema)
  .action(async ({ parsedInput, ctx }) => {
    await surfaced(
      changeMemberRoleCore({
        ...scope(ctx),
        membershipId: parsedInput.membershipId,
        role: parsedInput.role,
      }),
    );
    revalidateTeam(ctx.tenant.slug);
    return { ok: true };
  });

export const cancelInvitation = ownerClient
  .inputSchema(invitationActionSchema)
  .action(async ({ parsedInput, ctx }) => {
    await surfaced(cancelInvitationCore({ ...scope(ctx), invitationId: parsedInput.invitationId }));
    revalidateTeam(ctx.tenant.slug);
    return { ok: true };
  });

export const resendInvitation = approvedOwnerClient
  .use(rateLimit("member-invite", { perOrganization: true }))
  .inputSchema(invitationActionSchema)
  .action(async ({ parsedInput, ctx }) => {
    const { email, token } = await surfaced(
      renewInvitation({ ...scope(ctx), invitationId: parsedInput.invitationId }),
    );
    try {
      await sendInvitationEmail({
        to: email,
        token,
        organizationName: ctx.tenant.displayName,
        inviterName: ctx.session.user.name,
      });
    } catch (err) {
      console.error("[resend-invitation] email", err);
      throw new ActionError("The email could not be sent. Try again in a few minutes.");
    }
    revalidateTeam(ctx.tenant.slug);
    return { ok: true };
  });
