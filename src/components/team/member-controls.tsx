"use client";

import { useAction } from "next-safe-action/hooks";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import {
  cancelInvitation,
  changeMemberRole,
  removeMember,
  resendInvitation,
} from "@/actions/members";
import { Button } from "@/components/ui/button";
import { ORGANIZATION_ROLE_LABEL, type OrganizationRole } from "@/lib/auth/roles";

const ROLES = [
  "ORG_OWNER",
  "ORG_ADMIN",
  "ORG_INSTRUCTOR",
  "ORG_STUDENT",
] as const satisfies readonly OrganizationRole[];

const failed = ({ error }: { error: { serverError?: string } }) =>
  toast.error(error.serverError ?? "That didn't work. Please try again.");

/** Role and removal controls for one member. Rendered for owners; the actions check again. */
export function MemberControls({
  tenantSlug,
  membershipId,
  name,
  role,
}: {
  tenantSlug: string;
  membershipId: string;
  name: string;
  role: OrganizationRole;
}) {
  const router = useRouter();
  const change = useAction(changeMemberRole, {
    onSuccess: () => {
      toast.success("Role changed");
      router.refresh();
    },
    onError: (args) => {
      failed(args);
      router.refresh();
    },
  });
  const remove = useAction(removeMember, {
    onSuccess: () => {
      toast.success("Member removed");
      router.refresh();
    },
    onError: failed,
  });

  return (
    <div className="flex items-center gap-2">
      <select
        aria-label={`Role of ${name}`}
        className="h-8 rounded-lg border border-border bg-background px-2 text-xs font-semibold"
        value={role}
        disabled={change.isPending}
        onChange={(e) => {
          const next = ROLES.find((r) => r === e.target.value);
          if (next && window.confirm(`Change ${name} to ${ORGANIZATION_ROLE_LABEL[next]}?`)) {
            change.execute({ tenantSlug, membershipId, role: next });
          }
        }}
      >
        {ROLES.map((r) => (
          <option key={r} value={r}>
            {ORGANIZATION_ROLE_LABEL[r]}
          </option>
        ))}
      </select>
      <Button
        size="sm"
        variant="ghost"
        className="rounded-full"
        aria-label={`Remove ${name}`}
        disabled={remove.isPending}
        onClick={() => {
          if (window.confirm(
              `Remove ${name}? Their access through this organisation ends now, and invitations they sent that are still pending are cancelled.`,
            )) {
            remove.execute({ tenantSlug, membershipId });
          }
        }}
      >
        Remove
      </Button>
    </div>
  );
}

/** Resend and cancel for one invitation. A declined one can only be sent again. */
export function InvitationControls({
  tenantSlug,
  invitationId,
  email,
  declined = false,
}: {
  tenantSlug: string;
  invitationId: string;
  email: string;
  declined?: boolean;
}) {
  const router = useRouter();
  const resend = useAction(resendInvitation, {
    onSuccess: () => {
      toast.success("Invitation sent again");
      router.refresh();
    },
    onError: failed,
  });
  const cancel = useAction(cancelInvitation, {
    onSuccess: () => {
      toast.success("Invitation cancelled");
      router.refresh();
    },
    onError: failed,
  });
  const pending = resend.isPending || cancel.isPending;

  return (
    <div className="flex items-center gap-1">
      <Button
        size="sm"
        variant="ghost"
        className="rounded-full"
        aria-label={`Send the invitation to ${email} again`}
        disabled={pending}
        onClick={() => {
          if (!declined || window.confirm(`${email} declined. Send the invitation again?`)) {
            resend.execute({ tenantSlug, invitationId });
          }
        }}
      >
        Resend
      </Button>
      {declined ? null : (
        <Button
          size="sm"
          variant="ghost"
          className="rounded-full"
          aria-label={`Cancel the invitation to ${email}`}
          disabled={pending}
          onClick={() => cancel.execute({ tenantSlug, invitationId })}
        >
          Cancel
        </Button>
      )}
    </div>
  );
}
