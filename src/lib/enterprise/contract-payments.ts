import "server-only";

import { db } from "@/lib/db";
import { owedMinor, startedEarly } from "@/lib/enterprise/contract-state";
import { settledMinor } from "@/lib/enterprise/credit-math";
import { formatIstDate, istDay, istDayStart } from "@/lib/ist";
import { notifyStaffDaily } from "@/lib/observability/staff-notice";

/** Staff first hear of a payment this many days before it is due. */
export const DUE_SOON_DAYS = 7;
/** "Due soon" repeats weekly, "late" daily. A little under, as the schedule drifts. */
const SOON_AGAIN_AFTER_MS = 7 * 86_400_000 - 4 * 3_600_000;

/**
 * The daily look at contracts that are not paid in full: one notice to staff for all of them. The college hears
 * nothing from here, and nothing stops by itself: staff remind it, or cancel the contract.
 */
export async function remindAboutContractPayments(now = new Date()) {
  const open = await db.proforma.findMany({
    where: {
      cancelledAt: null,
      dueAt: { lt: istDayStart(istDay(now) + DUE_SOON_DAYS + 1) },
      orgLicense: { status: { not: "CANCELLED" } },
    },
    orderBy: { dueAt: "asc" },
    select: {
      dueAt: true,
      orgLicense: {
        select: {
          confirmedValueMinor: true,
          activationOverrideReason: true,
          payments: {
            where: { status: "CAPTURED" },
            select: { amountMinor: true, taxDeductedMinor: true },
          },
        },
      },
    },
  });
  const unpaid = open.filter(
    ({ orgLicense: c }) => owedMinor({ ...c, settledMinor: settledMinor(c.payments) }) > 0n,
  );
  const late = unpaid.filter((p) => p.dueAt < now);
  const soon = unpaid.length - late.length;
  const counts = { contractPaymentsLate: late.length, contractPaymentsDueSoon: soon };
  if (unpaid.length === 0) return counts;

  const soonText = `Due in the next ${DUE_SOON_DAYS} days: ${soon}.`;
  if (late.length === 0) {
    await notifyStaffDaily(
      {
        category: "BILLING",
        title: "Contract payments are due soon",
        body: `${soonText} The first is due on ${formatIstDate(unpaid[0]!.dueAt)}.`,
        actionUrl: "/admin/licenses",
      },
      now,
      SOON_AGAIN_AFTER_MS,
    );
    return counts;
  }
  const started = late.filter((p) => startedEarly(p.orgLicense)).length;
  await notifyStaffDaily(
    {
      category: "BILLING",
      title: "Contract payments are late",
      body: [
        `Late: ${late.length}. The oldest was due on ${formatIstDate(late[0]!.dueAt)}.`,
        ...(started > 0 ? [`Started before payment: ${started}.`] : []),
        ...(soon > 0 ? [soonText] : []),
        "Nothing stops by itself: send a reminder from the contract, or cancel it.",
      ].join(" "),
      actionUrl: "/admin/licenses",
    },
    now,
  );
  return counts;
}
