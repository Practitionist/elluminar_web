import { redirect } from "next/navigation";

import { StatCard } from "@/components/dashboard/stat-card";
import type { PillTone } from "@/components/shared";
import { hasOrgRole } from "@/lib/auth/roles";
import { requireOrgTenant } from "@/lib/auth/session";
import { licenseFundsMinor, poolBalanceMinor } from "@/lib/enterprise/credit-math";
import { tenantLabels } from "@/lib/enterprise/labels";
import { db } from "@/lib/db";
import { formatMoney } from "@/lib/money";

export const metadata = { title: "Organisation overview" };

export default async function OrgOverviewPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const { tenantSlug } = await params;
  const { tenant, membership } = await requireOrgTenant(tenantSlug);
  // Seat, spend and headcount totals are the administrators' business. A learner's own page is
  // /learn/org. (No membership here means platform staff.)
  if (membership && !hasOrgRole(membership.role, ["ORG_OWNER", "ORG_ADMIN"])) redirect("/learn/org");
  const labels = tenantLabels(tenant.type);

  const [licenses, memberCount, programCount, activeCohorts] =
    await Promise.all([
      db.license.findMany({
        where: { organizationId: tenant.id, status: "ACTIVE" },
        include: {
          seatsAssigned: {
            where: { status: { in: ["INVITED", "ACTIVATED"] } },
          },
          redemptions: { select: { amountMinor: true } },
          payments: { where: { status: "CAPTURED" }, select: { amountMinor: true, taxDeductedMinor: true } },
        },
      }),
      db.membership.count({ where: { organizationId: tenant.id, status: "ACTIVE" } }),
      db.program.count({ where: { organizationId: tenant.id } }),
      db.programGroup.count({
        where: {
          organizationId: tenant.id,
          status: { in: ["OPEN", "RUNNING"] },
        },
      }),
    ]);

  // A free trial is counted apart: its seats were not bought.
  const contracts = licenses.filter((l) => l.basis === "PAID");
  const trialSeats = licenses.filter((l) => l.basis === "TRIAL");
  const seatLicenses = contracts.filter((l) => l.kind !== "CREDIT_POOL");
  const seatsLicensed = seatLicenses.reduce((s, l) => s + l.seats, 0);
  const seatsUsed = seatLicenses.reduce((s, l) => s + l.seatsAssigned.length, 0);
  const pools = licenses.filter((l) => l.kind === "CREDIT_POOL");
  const poolBalance = pools.reduce(
    (s, l) =>
      s +
      poolBalanceMinor(
        licenseFundsMinor(l),
        l.redemptions.reduce((c, r) => c + r.amountMinor, 0n),
      ),
    0n,
  );

  const stats: {
    label: string;
    value: string;
    icon: string;
    tone: PillTone;
  }[] = [
    {
      label: "Active contracts",
      value: String(contracts.length),
      icon: "licenses",
      tone: "primary",
    },
    {
      label: "Seats used / licensed",
      value: `${seatsUsed} / ${seatsLicensed}`,
      icon: "roster",
      tone: "info",
    },
    ...(trialSeats.length > 0
      ? [
          {
            label: "Free trial seats",
            value: `${trialSeats.reduce((n, l) => n + l.seatsAssigned.length, 0)} / ${trialSeats.reduce((n, l) => n + l.seats, 0)}`,
            icon: "roster",
            tone: "neutral" as PillTone,
          },
        ]
      : []),
    ...(pools.length > 0
      ? [
          {
            label: "Credit balance",
            value: formatMoney(poolBalance),
            icon: "earnings",
            tone: "success" as PillTone,
          },
        ]
      : []),
    {
      label: labels.members,
      value: String(memberCount),
      icon: "community",
      tone: "distinction",
    },
    {
      label: "Programs",
      value: String(programCount),
      icon: "programs",
      tone: "primary",
    },
    {
      label: "Active cohorts",
      value: String(activeCohorts),
      icon: "cohorts",
      tone: "info",
    },
  ];

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
        Overview
      </h1>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
        {stats.map((s) => (
          <StatCard key={s.label} {...s} />
        ))}
      </div>
      <div className="rounded-2xl border border-border bg-card p-6">
        <div className="text-sm font-extrabold">Getting started</div>
        <p className="mt-2 text-sm text-muted-foreground">
          1. Ask for a contract (seats or credit pool) · 2. Import your{" "}
          {labels.members.toLowerCase()} roster · 3. Build a program and enroll a
          cohort · 4. Track completion in Reports.
        </p>
      </div>
    </div>
  );
}
