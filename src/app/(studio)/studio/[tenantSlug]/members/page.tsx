import { TeamList } from "@/components/team/team-list";
import { requireStudioTenant } from "@/lib/auth/session";
import { canSell } from "@/lib/auth/tenant-access";

import { InviteMemberForm } from "./invite-member-form";

export const metadata = { title: "Team" };

export default async function StudioMembersPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const { tenantSlug } = await params;
  // Lists member emails and pending invitations — not for instructors.
  const { tenant, membership } = await requireStudioTenant(tenantSlug, ["ORG_OWNER", "ORG_ADMIN"]);

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
          Team
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Owners manage everything; admins manage content and commerce;
          instructors create and teach.
        </p>
      </div>

      {canSell(tenant) ? (
        <InviteMemberForm tenantSlug={tenant.slug} />
      ) : (
        <p className="text-sm text-muted-foreground">
          You can invite your team once your studio is approved.
        </p>
      )}

      <TeamList
        organizationId={tenant.id}
        tenantSlug={tenant.slug}
        viewerRole={membership?.role ?? null}
      />
    </div>
  );
}
