"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { changePlatformCoupon, changeTenantCoupon, stopPlatformCoupon, stopTenantCoupon } from "@/actions/coupons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { istInputValue, parseIstDayEnd } from "@/lib/ist";

export type CouponLimits = { id: string; code: string; endsAt: Date | null; maxRedemptions: number | null };

/** Stops a coupon, or changes its end and its number of uses. Without `tenantSlug` it is the platform's own. */
export function CouponControls({ coupon, tenantSlug }: { coupon: CouponLimits; tenantSlug?: string }) {
  const [editing, setEditing] = useState(false);
  const onError = ({ error }: { error: { serverError?: string } }) =>
    toast.error(error.serverError ?? "That did not work.");
  const stopped = { onSuccess: () => toast.success("Stopped. Nobody can use this code from now on."), onError };
  const changed = {
    onSuccess: () => {
      setEditing(false);
      toast.success("Saved.");
    },
    onError,
  };
  const stopPlatform = useAction(stopPlatformCoupon, stopped);
  const stopTenant = useAction(stopTenantCoupon, stopped);
  const changePlatform = useAction(changePlatformCoupon, changed);
  const changeTenant = useAction(changeTenantCoupon, changed);
  const isPending = [stopPlatform, stopTenant, changePlatform, changeTenant].some((action) => action.isPending);
  const { id: couponId, code, endsAt, maxRedemptions } = coupon;
  const seen = { endsAt, maxRedemptions };
  const lastDay = endsAt ? istInputValue(endsAt).slice(0, 10) : "";

  return (
    <div className="flex w-full flex-wrap items-end gap-2">
      <Button size="sm" variant="outline" disabled={isPending} onClick={() => setEditing(!editing)}>
        {editing ? "Go back" : "Change end or uses"}
      </Button>
      <Button
        size="sm"
        variant="destructive"
        disabled={isPending}
        onClick={() => {
          if (!window.confirm(`Stop ${code} for good? Orders that were made with it keep their price.`)) return;
          if (tenantSlug) stopTenant.execute({ tenantSlug, couponId });
          else stopPlatform.execute({ couponId });
        }}
      >
        Stop it
      </Button>
      {editing ? (
        <form
          className="flex w-full flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const day = String(form.get("endsAt"));
            const uses = String(form.get("maxRedemptions"));
            const limits = {
              endsAt: day === lastDay ? endsAt : day ? parseIstDayEnd(day) : null,
              maxRedemptions: uses ? Number(uses) : null,
            };
            if (tenantSlug) changeTenant.execute({ tenantSlug, couponId, limits, seen });
            else changePlatform.execute({ couponId, limits, seen });
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor={`ends-${couponId}`}>Last day (blank = no end)</Label>
            <Input id={`ends-${couponId}`} name="endsAt" type="date" defaultValue={lastDay} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`uses-${couponId}`}>Number of uses (blank = no limit)</Label>
            <Input id={`uses-${couponId}`} name="maxRedemptions" type="number" min={1} defaultValue={maxRedemptions ?? ""} />
          </div>
          <Button type="submit" size="sm" disabled={isPending}>
            Save
          </Button>
          <p className="w-full text-xs text-muted-foreground">
            The discount and what it is for can&apos;t be changed. Stop this one and make another.
          </p>
        </form>
      ) : null}
    </div>
  );
}
