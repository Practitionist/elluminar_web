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
import { requireOrgTenant } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { tenantLabels } from "@/lib/enterprise/labels";

import { RosterImportForm } from "./roster-import-form";
import { SeatActionButtons } from "./seat-action-buttons";

export const metadata = { title: "Roster" };

const SEAT_STATUS_TONE: Record<SeatStatus, PillTone> = {
  INVITED: "distinction",
  ACTIVATED: "success",
  REVOKED: "destructive",
};

export default async function RosterPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const { tenantSlug } = await params;
  const { tenant } = await requireOrgTenant(tenantSlug, ["OWNER", "ADMIN"]);
  const labels = tenantLabels(tenant.type);

  const licenses = await db.orgLicense.findMany({
    where: { organizationId: tenant.id },
    orderBy: { createdAt: "desc" },
    include: {
      program: { select: { title: true } },
      seatsAssigned: {
        orderBy: { assignedAt: "desc" },
        include: { user: { select: { name: true, email: true } } },
      },
    },
  });

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
          {labels.members} roster
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Import a CSV (email,name) per license. Seats activate automatically
          when the invitee signs in with a verified matching email.
        </p>
      </div>

      {licenses.length === 0 ? (
        <div className="rounded-2xl border border-border bg-card px-6 py-8 text-center text-sm text-muted-foreground">
          Create a license first — rosters attach to licenses.
        </div>
      ) : (
        licenses.map((license) => {
          // A credit pool has no seats: importing its roster sends MEMBER invitations, and an
          // accepted invitation is what lets the learner redeem from the pool.
          if (license.kind === "CREDIT_POOL") {
            return (
              <div key={license.id} className="rounded-2xl border border-border bg-card p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-base font-extrabold">Credit pool</div>
                    <div className="mt-0.5 text-xs font-semibold text-muted-foreground">
                      Invite {labels.members.toLowerCase()} · {license.status.toLowerCase()}
                    </div>
                  </div>
                  <RosterImportForm tenantSlug={tenantSlug} licenseId={license.id} />
                </div>
              </div>
            );
          }
          const active = license.seatsAssigned.filter((s) => s.status !== "REVOKED");
          return (
            <div key={license.id} className="rounded-2xl border border-border bg-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-base font-extrabold">
                    {license.kind === "PROGRAM"
                      ? `Program: ${license.program?.title ?? "—"}`
                      : "Catalog seats"}
                  </div>
                  <div className="mt-0.5 text-xs font-semibold text-muted-foreground">
                    {active.length} / {license.seats} seats ·{" "}
                    {license.status.toLowerCase()}
                  </div>
                </div>
                <RosterImportForm tenantSlug={tenantSlug} licenseId={license.id} />
              </div>
              <div className="mt-4">
                {license.seatsAssigned.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No seats yet — import a roster.</p>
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
                      {license.seatsAssigned.map((seat) => (
                        <TableRow key={seat.id}>
                          <TableCell>
                            <div className="font-medium">
                              {seat.user?.name ?? seat.inviteEmail}
                            </div>
                            <div className="text-xs text-muted-foreground">
                              {seat.user?.email ?? "invited — not signed up yet"}
                            </div>
                          </TableCell>
                          <TableCell>
                            <Pill tone={SEAT_STATUS_TONE[seat.status] ?? "neutral"}>
                              {seat.status.toLowerCase()}
                            </Pill>
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground">
                            {(seat.activatedAt ?? seat.assignedAt).toLocaleDateString("en-IN", {
                              dateStyle: "medium",
                            })}
                          </TableCell>
                          <TableCell className="text-right">
                            {seat.status !== "REVOKED" && (
                              <SeatActionButtons tenantSlug={tenantSlug} seatId={seat.id} />
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
