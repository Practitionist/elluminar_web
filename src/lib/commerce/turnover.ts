import "server-only";

import { financialYearStart, indianFinancialYear } from "@/lib/commerce/invoice-number";
import { getPlatformSettings } from "@/lib/commerce/pricing";
import { db } from "@/lib/db";
import { notifyStaffDaily } from "@/lib/observability/staff-notice";

/** Three quarters of the limit: registering takes weeks, so staff hear before it is due. */
const WARN_AT_PERCENT = 75n;
/** The notice stays true for months, so it repeats weekly. A little under, as the schedule drifts. */
const REPEAT_AFTER_MS = 7 * 86_400_000 - 4 * 3_600_000;

export type TurnoverLevel = "below" | "near" | "reached";

export function turnoverLevel(turnoverMinor: bigint, limitMinor: bigint): TurnoverLevel {
  if (turnoverMinor >= limitMinor) return "reached";
  return turnoverMinor * 100n >= limitMinor * WARN_AT_PERCENT ? "near" : "below";
}

/**
 * Everything sold this financial year: what was received, and income tax that colleges deducted from it. Refunds are not taken off, so the warning can come early
 * but not late. Test-mode money is not turnover.
 */
export async function financialYearTurnoverMinor(now: Date): Promise<bigint> {
  const { _sum } = await db.payment.aggregate({
    where: {
      capturedAt: { gte: financialYearStart(indianFinancialYear(now)), lte: now },
      status: { in: ["CAPTURED", "PARTIALLY_REFUNDED", "REFUNDED"] },
      OR: [{ mode: null }, { mode: "LIVE" }],
    },
    _sum: { amountMinor: true, taxDeductedMinor: true },
  });
  return (_sum.amountMinor ?? 0n) + (_sum.taxDeductedMinor ?? 0n);
}

/** Tells staff when yearly sales near the GST registration limit. Silent once registered. */
export async function remindAboutGstLimit(now = new Date()) {
  const { gstRegistered, gstTurnoverLimitMinor } = await getPlatformSettings();
  if (gstRegistered) return { gstLimitStaffTold: 0 };
  const turnoverMinor = await financialYearTurnoverMinor(now);
  const level = turnoverLevel(turnoverMinor, gstTurnoverLimitMinor);
  if (level === "below") return { gstLimitStaffTold: 0 };

  const percent = (turnoverMinor * 100n) / gstTurnoverLimitMinor;
  const gstLimitStaffTold = await notifyStaffDaily(
    `gst-limit-${level}`,
    {
      category: "BILLING",
      title:
        level === "reached"
          ? "Yearly sales have reached the GST registration limit"
          : "Yearly sales are nearing the GST registration limit",
      body: `Sales on this site since 1 April are at ${percent}% of the limit. The company's other sales count towards it too and are not included here. Speak to the accountant about registering.`,
      actionUrl: "/admin",
    },
    now,
    REPEAT_AFTER_MS,
  );
  return { gstLimitStaffTold };
}
