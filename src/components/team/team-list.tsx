import { Pill, type PillTone } from "@/components/shared";
import type { MemberRole } from "@/generated/prisma/enums";
import { hasOrgRole } from "@/lib/auth/roles";
import { db } from "@/lib/db";

import { InvitationControls, MemberControls } from "./member-controls";

const ROLE_TONE: Record<MemberRole, PillTone> = {
  OWNER: "primary",
  ADMIN: "distinction",
  INSTRUCTOR: "info",
  MEMBER: "neutral",
};

/**
 * Members and pending invitations of one organization, with the owner-only controls. The page that
 * renders it must already have checked that the viewer is an owner or an admin.
 *
 * An invitation shows only the address that was typed. Whether that address has an account, and
 * the person's name, stay hidden until they accept.
 */
export async function TeamList({
  organizationId,
  tenantSlug,
  viewerRole,
}: {
  organizationId: string;
  tenantSlug: string;
  /** Null for platform staff, who may act as an owner. */
  viewerRole: MemberRole | null;
}) {
  const canManage = viewerRole === null || hasOrgRole(viewerRole, ["OWNER"]);
  const [members, invitations] = await Promise.all([
    db.membership.findMany({
      where: { organizationId, status: "ACTIVE" },
      include: { user: { select: { name: true, email: true } } },
      orderBy: { createdAt: "asc" },
    }),
    // Lapsed ones too: an owner can send them again.
    db.invitation.findMany({
      where: { organizationId, status: "PENDING" },
      orderBy: { expiresAt: "asc" },
    }),
  ]);
  const now = new Date();

  return (
    <div className="space-y-2">
      {members.map((m) => (
        <div
          key={m.id}
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm"
        >
          <div>
            <div className="font-bold">{m.user.name}</div>
            <div className="text-xs text-muted-foreground">{m.user.email}</div>
          </div>
          {canManage ? (
            <MemberControls
              tenantSlug={tenantSlug}
              membershipId={m.id}
              name={m.user.name}
              role={m.role}
            />
          ) : (
            <Pill tone={ROLE_TONE[m.role]}>{m.role.toLowerCase()}</Pill>
          )}
        </div>
      ))}
      {invitations.map((i) => (
        <div
          key={i.id}
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-border px-4 py-3 text-sm"
        >
          <div className="text-muted-foreground">{i.email}</div>
          <div className="flex items-center gap-2">
            <Pill tone="neutral">
              {i.expiresAt > now ? "invited" : "invitation expired"} · {i.role.toLowerCase()}
            </Pill>
            {canManage ? (
              <InvitationControls tenantSlug={tenantSlug} invitationId={i.id} email={i.email} />
            ) : null}
          </div>
        </div>
      ))}
    </div>
  );
}
