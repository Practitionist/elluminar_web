import Link from "next/link";

import { CouponControls } from "@/components/ops/coupon-controls";
import { Pill } from "@/components/shared";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { formatIstDate } from "@/lib/ist";

import { AdminCouponCreate } from "./admin-coupon-create";

export const metadata = { title: "Coupons" };

export default async function AdminCouponsPage() {
  await requirePlatformAdmin();
  const include = {
    organization: { select: { displayName: true, slug: true } },
    _count: { select: { redemptions: true } },
  } as const;
  const orderBy = { createdAt: "desc" } as const;
  const running = { organizationId: null, active: true };
  // Every one that staff can stop is on the page, however many others there are.
  const [own, others] = await Promise.all([
    db.coupon.findMany({ where: running, orderBy, include }),
    db.coupon.findMany({ where: { NOT: running }, orderBy, take: 50, include }),
  ]);
  const coupons = [...own, ...others];

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
        Coupons
      </h1>
      <AdminCouponCreate />
      <div className="space-y-2">
        {coupons.map((c) => (
          <div
            key={c.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-3 text-sm"
          >
            <div>
              <span className="font-mono font-medium">{c.code}</span>
              <span className="text-muted-foreground"> · {c.name}</span>
              {c.organization && (
                <span className="text-xs text-muted-foreground">
                  {" "}
                  ·{" "}
                  <Link href={`/studio/${c.organization.slug}/coupons`} className="underline underline-offset-4">
                    {c.organization.displayName}
                  </Link>
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span>
                {c.discountType === "PERCENT"
                  ? `${(c.percentBps ?? 0) / 100}% off`
                  : `₹${Number(c.amountMinor ?? 0n) / 100} off`}
              </span>
              <Pill tone="neutral">
                {c._count.redemptions}
                {c.maxRedemptions ? `/${c.maxRedemptions}` : ""} used
              </Pill>
              {c.endsAt ? <span className="text-xs text-muted-foreground">until {formatIstDate(c.endsAt)}</span> : null}
              <Pill tone={c.active ? "success" : "neutral"}>
                {c.active ? "active" : "stopped"}
              </Pill>
            </div>
            {/* A studio's own is stopped on the studio's page. */}
            {c.active && !c.organizationId ? <CouponControls coupon={{ id: c.id, code: c.code, endsAt: c.endsAt, maxRedemptions: c.maxRedemptions }} /> : null}
          </div>
        ))}
      </div>
    </div>
  );
}
