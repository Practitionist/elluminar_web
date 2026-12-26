import "server-only";

import type { ProviderMode } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { ensureRazorpayPlan, fetchRazorpayPlanAmount } from "@/lib/payments/razorpay";

/**
 * The Razorpay plan that charges exactly today's price. A plan at Razorpay cannot be changed, so a new
 * price needs a new plan; people who subscribed before stay on theirs at the price they agreed to.
 *
 * `PlanProviderRef` holds the newest plan per plan, mode and interval. Razorpay is asked what it
 * charges each time, because only its answer says what the subscriber will pay.
 */
export async function razorpayPlanFor(input: {
  planId: string;
  planName: string;
  mode: ProviderMode;
  interval: "MONTHLY" | "ANNUAL";
  amountMinor: bigint;
}): Promise<string> {
  const { planId, mode, interval, amountMinor } = input;
  const key = { planId, provider: "RAZORPAY" as const, mode, interval, currency: "INR" };

  const stored = await db.planProviderRef.findUnique({
    where: { planId_provider_mode_interval_currency: key },
  });
  if (stored) {
    const charges = await fetchRazorpayPlanAmount(stored.providerPlanRef);
    if (charges.amountMinor === amountMinor && charges.currency === key.currency) {
      return stored.providerPlanRef;
    }
  }

  const created = await ensureRazorpayPlan({
    name: `${input.planName} (${interval.toLowerCase()})`,
    amountMinor,
    currency: key.currency,
    interval,
  });
  // Someone subscribing at the same moment may store theirs first. Both plans charge the same, so
  // this one is used either way, and the next subscriber finds one of them.
  if (stored) {
    await db.planProviderRef.updateMany({
      where: { id: stored.id, providerPlanRef: stored.providerPlanRef },
      data: { providerPlanRef: created },
    });
  } else {
    await db.planProviderRef.createMany({
      data: [{ ...key, providerPlanRef: created }],
      skipDuplicates: true,
    });
  }
  return created;
}
