import { ShoppingBag } from "lucide-react";
import Link from "next/link";

import { getActiveCart } from "@/lib/commerce/cart";
import { cartFingerprint, cartSummary } from "@/lib/commerce/cart-summary";
import { lowestPricesOfDiscounted } from "@/lib/commerce/lowest-prices";
import { Button } from "@/components/ui/button";
import { getSession } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { resolveCartPricing } from "@/lib/commerce/pricing";
import { COURSE_REFUND_TERMS, PROJECT_REFUND_TERMS, SEAT_REFUND_TERMS } from "@/lib/commerce/refund-terms";
import { formatMoney } from "@/lib/money";

import { CartLines } from "./cart-lines";
import { OrderSummary } from "./order-summary";

export const metadata = { title: "Cart" };

export default async function CartPage() {
  const session = await getSession();
  const cart = await getActiveCart();
  const pricing = cart
    ? await resolveCartPricing(cart.id, { userId: session?.user.id })
    : null;

  if (!pricing || (pricing.lines.length === 0 && pricing.unavailable.length === 0)) {
    return (
      <div className="mx-auto flex min-h-[50vh] w-full max-w-lg flex-col justify-center px-4 py-16 text-center">
        <div className="rounded-3xl border border-border bg-card p-8">
          <span className="mx-auto mb-5 inline-flex size-14 items-center justify-center rounded-2xl bg-primary-subtle text-primary-subtle-foreground">
            <ShoppingBag className="size-7" />
          </span>
          <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
            Your cart is empty
          </h1>
          <p className="mx-auto mt-2 max-w-sm text-muted-foreground">
            Courses and projects are independent line items — add exactly what
            you need.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Button render={<Link href="/courses" />} className="rounded-full">
              Browse courses
            </Button>
            <Button
              render={<Link href="/projects" />}
              variant="outline"
              className="rounded-full"
            >
              Explore projects
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const lowest = await lowestPricesOfDiscounted(pricing.lines);
  const buyerEmail = session
    ? ((await db.user.findUnique({ where: { id: session.user.id } }))?.email ?? "")
    : null;

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-12">
      <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
        Cart
      </h1>
      <div className="mt-8 grid gap-10 *:min-w-0 md:grid-cols-[1fr_320px]">
        <CartLines
          lines={[
            ...pricing.lines.map((l) => ({
              cartItemId: l.cartItemId,
              title: l.title,
              kind: l.itemType,
              detail: l.detail,
              amount: formatMoney(l.unitAmountMinor),
              discounted:
                l.discountMinor > 0n ? formatMoney(l.unitAmountMinor - l.discountMinor) : null,
              // Not the listed price, which may have been raised a day ago.
              before: lowest.find((p) => p.cartItemId === l.cartItemId && p.above)?.amount ?? null,
            })),
            ...pricing.unavailable.map((l) => ({
              cartItemId: l.cartItemId,
              title: l.title,
              kind: l.itemType,
              detail: `${l.reason} Remove it to check out.`,
              amount: "Not available",
              discounted: null,
              before: null,
            })),
          ]}
        />
        <aside>
          <div className="sticky top-20 rounded-2xl border border-border bg-card p-6">
            <div className="text-xs font-extrabold tracking-wider text-muted-foreground uppercase">
              Order summary
            </div>
            <OrderSummary
              key={`${cartFingerprint(pricing.lines)}/${pricing.unavailable.length}`}
              summary={cartSummary(pricing, lowest)}
              buyerEmail={buyerEmail}
              blocked={pricing.unavailable.length > 0}
            />
            <p className="mt-4 text-xs text-muted-foreground">
              {COURSE_REFUND_TERMS}{" "}
              {pricing.lines.some((l) => l.cohortId) ? `${SEAT_REFUND_TERMS} ` : null}
              {PROJECT_REFUND_TERMS}
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
