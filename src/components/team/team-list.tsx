import { Pill, type PillTone } from "@/components/shared";
import type { OrganizationRole } from "@/generated/prisma/enums";
import { roleMay } from "@/lib/auth/permissions";
import { ORGANIZATION_ROLE_LABEL } from "@/lib/auth/roles";
import { db } from "@/lib/db";
import { shownPerson, shownPersonSelect } from "@/lib/enterprise/organization-view";

import { InvitationControls, MemberControls } from "./member-controls";

const ROLE_TONE: Record<OrganizationRole, PillTone> = {
  ORG_OWNER: "primary",
  ORG_ADMIN: "distinction",
  ORG_INSTRUCTOR: "info",
  ORG_STUDENT: "neutral",
};

/**
 * Members and unanswered or declined invitations of one organization, with the owner-only controls. The page that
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
  viewerRole: OrganizationRole | null;
}) {
  const canManage = viewerRole === null || roleMay(viewerRole, "team.manage");
  const [rows, answers] = await Promise.all([
    db.membership.findMany({
      where: { organizationId, status: "ACTIVE" },
      include: { user: { select: shownPersonSelect(organizationId) } },
      orderBy: { createdAt: "asc" },
    }),
    // Lapsed and declined ones too: an owner can send them again.
    db.invitation.findMany({
      where: { organizationId, status: { in: ["PENDING", "DECLINED"] } },
      orderBy: { expiresAt: "asc" },
    }),
  ]);
  const members = rows.map((m) => ({ ...m, user: shownPerson(m.user) }));
  const open = new Set(answers.filter((i) => i.status === "PENDING").map((i) => i.email));
  const invitations = answers.filter((i) => i.status === "PENDING" || !open.has(i.email));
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
            <Pill tone={ROLE_TONE[m.role]}>{ORGANIZATION_ROLE_LABEL[m.role]}</Pill>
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
              {i.status === "DECLINED"
                ? "declined"
                : i.expiresAt > now
                  ? "invited"
                  : "invitation expired"}{" "}
              · {ORGANIZATION_ROLE_LABEL[i.role]}
            </Pill>
            {canManage ? (
              <InvitationControls
                tenantSlug={tenantSlug}
                invitationId={i.id}
                email={i.email}
                declined={i.status === "DECLINED"}
              />
            ) : null}
          </div>
        </div>
      ))}
    </div>
  );
}
