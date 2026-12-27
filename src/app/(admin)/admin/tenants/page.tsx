import { Pill } from "@/components/shared";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { buyingStatus, sellingStatus } from "@/lib/auth/tenant-access";
import { db } from "@/lib/db";

import { CreateEnterpriseDialog } from "./create-enterprise-dialog";
import { SideReview } from "./side-review";

export const metadata = { title: "Organisation approvals" };

export default async function AdminTenantsPage() {
  await requirePlatformAdmin();
  const organizations = await db.organization.findMany({
    where: { status: { not: "CLOSED" } },
    orderBy: { appliedAt: "asc" },
    include: {
      memberships: {
        where: { role: "ORG_OWNER", status: "ACTIVE" },
        select: { user: { select: { name: true, email: true } } },
      },
    },
  });
  // Whoever waits for a decision comes first, the longest wait at the top.
  const tenants = organizations
    .map((t) => ({ ...t, selling: sellingStatus(t), buying: buyingStatus(t) }))
    .map((t) => ({ ...t, waits: [t.selling, t.buying].includes("PENDING") }))
    .sort((a, b) => Number(b.waits) - Number(a.waits));

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
          Organisation approvals
        </h1>
        <CreateEnterpriseDialog />
      </div>
      {tenants.length === 0 ? (
        <p className="text-sm text-muted-foreground">No organisations yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                  Organisation
                </TableHead>
                <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                  Owner
                </TableHead>
                <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                  About
                </TableHead>
                <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                  Selling
                </TableHead>
                <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                  Buying
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tenants.map((t) => {
                const owner = t.memberships[0]?.user;
                return (
                  <TableRow key={t.id} className="border-t border-border">
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{t.displayName}</span>
                        <Pill tone="neutral">{t.type.toLowerCase()}</Pill>
                      </div>
                      <div className="text-xs text-muted-foreground">/c/{t.slug}</div>
                    </TableCell>
                    <TableCell>
                      <div>{owner?.name}</div>
                      <div className="text-xs text-muted-foreground">{owner?.email}</div>
                    </TableCell>
                    <TableCell className="max-w-xs">
                      <p className="line-clamp-2 text-sm text-muted-foreground">
                        {t.about || "—"}
                      </p>
                    </TableCell>
                    <TableCell>
                      <SideReview tenantId={t.id} side="sell" status={t.selling} />
                    </TableCell>
                    <TableCell>
                      <SideReview tenantId={t.id} side="buy" status={t.buying} />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
