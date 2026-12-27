import { Pill, type PillTone } from "@/components/shared";
import type { SeatStatus } from "@/generated/prisma/enums";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TeamList } from "@/components/team/team-list";
import { requireOrgTenant } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { tenantLabels } from "@/lib/enterprise/labels";
import { shownPerson, shownPersonSelect } from "@/lib/enterprise/organization-view";
import { formatIstDate } from "@/lib/ist";

import { RosterImportForm } from "./roster-import-form";
import { SeatActionButtons } from "./seat-action-buttons";

export const metadata = { title: "Roster" };

const SEAT_STATUS_TONE: Record<SeatStatus, PillTone> = {
  INVITED: "distinction",
  ACTIVATED: "success",
  REVOKED: "destructive",
};

export default async function RosterPage({ params }: { params: Promise<{ tenantSlug: string }> }) {
  const { tenantSlug } = await params;
  const { tenant, membership } = await requireOrgTenant(tenantSlug, ["ORG_OWNER", "ORG_ADMIN"]);
  const labels = tenantLabels(tenant.type);

  const licenses = await db.license.findMany({
    where: { organizationId: tenant.id },
    orderBy: { createdAt: "desc" },
    include: {
      program: { select: { title: true } },
      seatsAssigned: {
        orderBy: { assignedAt: "desc" },
        include: { user: { select: shownPersonSelect(tenant.id) } },
      },
    },
  });

  const invitations = await db.invitation.findMany({
    where: { organizationId: tenant.id, status: { in: ["DECLINED", "PENDING"] } },
    select: { email: true, status: true, remindersStoppedAt: true },
  });
  const emailsWith = (status: "DECLINED" | "PENDING") =>
    invitations.filter((i) => i.status === status).map((i) => i.email.toLowerCase());
  const pending = new Set(emailsWith("PENDING"));
  // A newer invitation to the same address is open again.
  const declined = new Set(emailsWith("DECLINED").filter((email) => !pending.has(email)));

  const stopped = new Set(
    invitations.filter((i) => i.remindersStoppedAt).map((i) => i.email.toLowerCase()),
  );

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
          {labels.members} roster
        </h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Import a CSV (email,name) per active license. Each person gets an invitation; their seat
          activates when they accept it with that email.
        </p>
      </div>

      {licenses.length === 0 ? (
        <div className="border-border bg-card text-muted-foreground rounded-2xl border px-6 py-8 text-center text-sm">
          Ask for a contract first: a roster belongs to one.
        </div>
      ) : (
        licenses.map((license) => {
          // A credit pool has no seats: importing its roster sends ORG_STUDENT invitations, and an
          // accepted invitation is what lets the learner redeem from the pool.
          if (license.kind === "CREDIT_POOL") {
            return (
              <div key={license.id} className="border-border bg-card rounded-2xl border p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-base font-extrabold">Credit pool</div>
                    <div className="text-muted-foreground mt-0.5 text-xs font-semibold">
                      Invite {labels.members.toLowerCase()} · {license.status.toLowerCase()}
                    </div>
                  </div>
                  {license.status === "ACTIVE" ? (
                    <RosterImportForm tenantSlug={tenantSlug} licenseId={license.id} />
                  ) : null}
                </div>
              </div>
            );
          }
          const active = license.seatsAssigned.filter((s) => s.status !== "REVOKED");
          return (
            <div key={license.id} className="border-border bg-card rounded-2xl border p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-base font-extrabold">
                    {license.kind === "PROGRAM"
                      ? `Program: ${license.program?.title ?? "—"}`
                      : "Catalog seats"}
                  </div>
                  <div className="text-muted-foreground mt-0.5 text-xs font-semibold">
                    {active.length} / {license.seats} seats · {license.status.toLowerCase()}
                  </div>
                </div>
                {license.status === "ACTIVE" ? (
                  <RosterImportForm tenantSlug={tenantSlug} licenseId={license.id} />
                ) : null}
              </div>
              <div className="mt-4">
                {license.seatsAssigned.length === 0 ? (
                  <p className="text-muted-foreground text-sm">No seats yet — import a roster.</p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{labels.member}</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Since</TableHead>
                        <TableHead className="text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {license.seatsAssigned.map((seat) => {
                        // Only a seat its holder took up says who they are. Before that (and
                        // after a revoke) the roster shows the address that was typed.
                        const holder = seat.status === "ACTIVATED" && seat.user ? shownPerson(seat.user) : null;
                        const typed = seat.inviteEmail?.toLowerCase() ?? "";
                        return (
                          <TableRow key={seat.id}>
                            <TableCell>
                              <div className="font-medium">{holder?.name ?? seat.inviteEmail}</div>
                              <div className="text-muted-foreground text-xs">
                                {holder?.email ??
                                  (seat.status !== "INVITED"
                                    ? ""
                                    : declined.has(typed)
                                      ? "invitation declined; revoke the seat to give it to someone else"
                                      : stopped.has(typed)
                                        ? "invitation not accepted yet; reminders stopped"
                                        : "invitation not accepted yet")}
                              </div>
                              {holder && typed && typed !== holder.email.toLowerCase() ? (
                                <div className="text-muted-foreground text-xs">
                                  invited as {seat.inviteEmail}
                                </div>
                              ) : null}
                            </TableCell>
                            <TableCell>
                              <Pill tone={SEAT_STATUS_TONE[seat.status] ?? "neutral"}>
                                {seat.status.toLowerCase()}
                              </Pill>
                            </TableCell>
                            <TableCell className="text-muted-foreground text-sm">
                              {formatIstDate(seat.activatedAt ?? seat.assignedAt)}
                            </TableCell>
                            <TableCell className="text-right">
                              {seat.status !== "REVOKED" && (
                                <SeatActionButtons tenantSlug={tenantSlug} seatId={seat.id} />
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                )}
              </div>
            </div>
          );
        })
      )}

      <section className="space-y-3">
        <div>
          <h2 className="font-display text-xl font-medium tracking-tight">
            People and invitations
          </h2>
          <p className="text-muted-foreground mt-1 text-sm">
            Everyone who has joined {tenant.displayName}, and invitations still waiting. Only owners
            can change roles, remove people, or resend and cancel invitations.
          </p>
        </div>
        <TeamList
          organizationId={tenant.id}
          tenantSlug={tenantSlug}
          viewerRole={membership?.role ?? null}
        />
      </section>
    </div>
  );
}
