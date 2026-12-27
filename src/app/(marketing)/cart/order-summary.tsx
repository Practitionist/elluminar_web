"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import { previewCoupon } from "@/actions/cart";
import { Pill } from "@/components/shared/pill";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { CartSummary } from "@/lib/commerce/cart-summary";

import { CheckoutButton } from "./checkout-button";

function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="text-muted-foreground flex items-center gap-1.5">{label}</span>
      <span className="font-semibold tabular-nums">{children}</span>
    </div>
  );
}

/**
 * The totals, the coupon box and the button that uses both. The page gives it a new `key` when the
 * cart changes, so a preview of the old cart is never left on screen.
 */
export function OrderSummary({
  summary,
  buyerEmail,
  blocked,
}: {
  summary: CartSummary;
  /** Null for a visitor who is not signed in. */
  buyerEmail: string | null;
  /** Something in the cart can't be bought. */
  blocked: boolean;
}) {
  const router = useRouter();
  const [applied, setApplied] = useState<CartSummary | null>(null);
  const [code, setCode] = useState("");
  const { execute, isPending, result, reset } = useAction(previewCoupon, {
    onSuccess: ({ data }) => {
      if (!data) return;
      if (data.fingerprint === summary.fingerprint) {
        setApplied(data);
        return;
      }
      toast.info("Your cart changed in another tab. Check it, then apply the code again.");
      router.refresh();
    },
  });
  const shown = applied ?? summary;
  const problem = result.serverError ?? result.validationErrors?.couponCode?._errors?.[0] ?? null;

  return (
    <>
      <div className="mt-4 space-y-3 text-sm" aria-live="polite">
        <Row label="Subtotal">{shown.subtotal}</Row>
        {shown.discount ? (
          <Row
            label={
              <>
                Discount
                {shown.member ? (
                  <Pill tone="success" className="px-2 py-0.5 text-[10px]">
                    Member
                  </Pill>
                ) : null}
              </>
            }
          >
            <span className="text-success-subtle-foreground">−{shown.discount}</span>
          </Row>
        ) : null}
        {shown.coupon ? (
          <>
            <Row label="Total before coupon">{shown.coupon.totalBefore}</Row>
            <Row label={<span className="break-all">Coupon {shown.coupon.code}</span>}>
              <span className="text-success-subtle-foreground">−{shown.coupon.discount}</span>
            </Row>
          </>
        ) : null}
        {shown.lowest.length > 0 ? (
          <div className="text-muted-foreground text-xs">
            <p>Lowest price in the last 30 days, before any discount:</p>
            <ul>
              {shown.lowest.map(({ title, amount }, i) => (
                <li key={i} className="flex justify-between gap-3">
                  <span className="truncate">{title}</span>
                  <span className="tabular-nums">{amount}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {shown.tax ? (
          <div className="text-muted-foreground flex justify-between text-xs">
            <span>Includes GST</span>
            <span>{shown.tax}</span>
          </div>
        ) : null}
        <div className="border-border font-display flex items-baseline justify-between border-t pt-3 text-lg font-medium">
          <span>{shown.coupon ? "New total" : "Total"}</span>
          <span>{shown.total}</span>
        </div>
      </div>

      {buyerEmail !== null && !blocked && !summary.free ? (
        applied?.coupon ? (
          <Button
            variant="ghost"
            size="sm"
            className="mt-3 rounded-full"
            onClick={() => {
              setApplied(null);
              setCode("");
              reset();
            }}
          >
            Remove coupon
          </Button>
        ) : (
          <form
            className="mt-4 space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              execute({ couponCode: code });
            }}
          >
            <Label htmlFor="coupon">Coupon code</Label>
            <div className="flex gap-2">
              <Input
                id="coupon"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                maxLength={40}
                autoComplete="off"
                autoCapitalize="characters"
                aria-invalid={problem !== null}
                aria-describedby={problem ? "coupon-problem" : undefined}
              />
              <Button type="submit" variant="outline" disabled={isPending || !code.trim()}>
                {isPending ? "Checking…" : "Apply"}
              </Button>
            </div>
            {problem ? (
              <p id="coupon-problem" role="alert" className="text-destructive text-sm">
                {problem}
              </p>
            ) : null}
          </form>
        )
      ) : null}

      <div className="mt-5">
        {blocked ? (
          <Button disabled className="w-full rounded-full">
            Remove unavailable items first
          </Button>
        ) : buyerEmail !== null ? (
          <CheckoutButton
            key={applied?.coupon?.code ?? ""}
            email={buyerEmail}
            couponCode={applied?.coupon?.code}
            free={shown.free}
            disabled={isPending}
          />
        ) : (
          <Button render={<Link href="/sign-in?next=/cart" />} className="w-full rounded-full">
            {summary.free ? "Sign in to enrol for free" : "Sign in to checkout"}
          </Button>
        )}
      </div>
    </>
  );
}
