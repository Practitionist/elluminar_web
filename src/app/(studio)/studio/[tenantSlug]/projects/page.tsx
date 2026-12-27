import Link from "next/link";

import { Pill, type PillTone } from "@/components/shared";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { CONTENT_TEAM_ROLES } from "@/lib/auth/roles";
import { requireStudioTenant } from "@/lib/auth/session";
import { OWN_LIST_PRICE } from "@/lib/commerce/list-price";
import { db } from "@/lib/db";
import { NEWEST_VERSION } from "@/lib/learning/project-versions";
import { formatMoney } from "@/lib/money";

export const metadata = { title: "Projects" };

const STATUS_TONE: Record<string, PillTone> = {
  PUBLISHED: "success",
  DRAFT: "neutral",
  ARCHIVED: "neutral",
};

export default async function StudioProjectsPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const { tenantSlug } = await params;
  const { tenant } = await requireStudioTenant(tenantSlug, CONTENT_TEAM_ROLES);

  const projects = await db.project.findMany({
    where: { organizationId: tenant.id },
    orderBy: { product: { updatedAt: "desc" } },
    include: {
      product: { include: { prices: { where: { ...OWN_LIST_PRICE, mentorLevel: null } } } },
      _count: { select: { runs: true } },
      versions: {
        ...NEWEST_VERSION,
        select: { submittedAt: true, approvedAt: true, _count: { select: { steps: true } } },
      },
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
          Mentor-guided projects
        </h1>
        <Button
          render={<Link href={`/studio/${tenantSlug}/projects/new`} />}
          className="rounded-full"
        >
          New project
        </Button>
      </div>
      {projects.length === 0 ? (
        <div className="rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground">
          No projects yet — projects are your highest-signal (and highest-priced) offering.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Project</TableHead>
                <TableHead>Tier</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Sales</TableHead>
                <TableHead>Price</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {projects.map((p) => (
                <TableRow key={p.id}>
                  <TableCell>
                    <Link
                      href={`/studio/${tenantSlug}/projects/${p.id}`}
                      className="font-bold hover:underline"
                    >
                      {p.product.title}
                    </Link>
                    <div className="text-xs text-muted-foreground">
                      {p.versions[0]?._count.steps ?? 0} steps
                    </div>
                  </TableCell>
                  <TableCell>
                    <Pill tone="distinction">{p.tier.toLowerCase()}</Pill>
                  </TableCell>
                  <TableCell>
                    <Pill tone={STATUS_TONE[p.product.status] ?? "neutral"}>
                      {p.product.status.toLowerCase()}
                    </Pill>
                    {p.versions[0]?.submittedAt && !p.versions[0].approvedAt ? (
                      <Pill tone="distinction">in review</Pill>
                    ) : null}
                  </TableCell>
                  <TableCell>{p._count.runs}</TableCell>
                  <TableCell>
                    {p.product.prices[0] ? formatMoney(p.product.prices[0].amountMinor) : "—"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
