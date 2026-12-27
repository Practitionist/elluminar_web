import "server-only";

import { db } from "@/lib/db";
import { owedMinor, startedEarly } from "@/lib/enterprise/contract-state";
import { settledMinor } from "@/lib/enterprise/credit-math";
import { formatIstDate, istDay, istDayStart } from "@/lib/ist";
import { notifyStaffDaily } from "@/lib/observability/staff-notice";

/** Staff first hear of a payment this many days before it is due. */
export const DUE_SOON_DAYS = 7;
/** "Late" repeats daily for this long after a due date, then weekly, so that an old debt does not become noise. */
export const DAILY_FOR_DAYS = 30;
/** "Due soon" repeats weekly. A little under, as the schedule drifts. */
const WEEKLY_MS = 7 * 86_400_000 - 4 * 3_600_000;

/**
 * The daily look at contracts that are not paid in full: one notice to staff for all of them. The college hears
 * nothing from here, and nothing stops by itself: staff remind it, or cancel the contract. A contract that is over stays
 * here while its proforma is open: students had started before it was paid. One that needs a proforma and has none is
 * counted too, or its debt would be forgotten (`countUndated`).
 */
export async function remindAboutContractPayments(now = new Date()) {
  const open = await db.proforma.findMany({
    where: {
      cancelledAt: null,
      dueAt: { lt: istDayStart(istDay(now) + DUE_SOON_DAYS + 1) },
    },
    orderBy: { dueAt: "asc" },
    select: {
      dueAt: true,
      license: {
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
    ({ license: c }) => owedMinor({ ...c, settledMinor: settledMinor(c.payments) }) > 0n,
  );
  const late = unpaid.filter((p) => p.dueAt < now);
  const soon = unpaid.length - late.length;
  const undated = await countUndated();
  const counts = {
    contractPaymentsLate: late.length,
    contractPaymentsDueSoon: soon,
    contractPaymentsUndated: undated,
  };
  if (unpaid.length === 0 && undated === 0) return counts;
  const undatedText =
    undated > 0
      ? [`Unpaid without a due date: ${undated}. Issue a proforma for each on its contract.`]
      : [];

  const soonText = `Due in the next ${DUE_SOON_DAYS} days: ${soon}.`;
  if (unpaid.length === 0) {
    await notifyStaffDaily(
      "contracts-undated",
      {
        category: "BILLING",
        title: "Contracts are unpaid without a due date",
        body: undatedText.join(" "),
        actionUrl: "/admin/licenses",
      },
      now,
      WEEKLY_MS,
    );
    return counts;
  }
  if (late.length === 0) {
    await notifyStaffDaily(
      "contract-payments-soon",
      {
        category: "BILLING",
        title: "Contract payments are due soon",
        body: [
          `${soonText} The first is due on ${formatIstDate(unpaid[0]!.dueAt)}.`,
          ...undatedText,
        ].join(" "),
        actionUrl: "/admin/licenses",
      },
      now,
      WEEKLY_MS,
    );
    return counts;
  }
  const recent = late.some((p) => now.getTime() - p.dueAt.getTime() < DAILY_FOR_DAYS * 86_400_000);
  const started = late.filter((p) => startedEarly(p.license)).length;
  await notifyStaffDaily(
    "contract-payments-late",
    {
      category: "BILLING",
      title: "Contract payments are late",
      body: [
        `Late: ${late.length}. The oldest was due on ${formatIstDate(late[0]!.dueAt)}.`,
        ...(started > 0 ? [`Started before payment: ${started}.`] : []),
        ...(soon > 0 ? [soonText] : []),
        ...undatedText,
        "Nothing stops by itself: send a reminder from the contract, cancel it, or withdraw the proforma of one that is over.",
      ].join(" "),
      actionUrl: "/admin/licenses",
    },
    now,
    ...(recent ? [] : [WEEKLY_MS]),
  );
  return counts;
}

/**
 * Contracts that run, or ran before they were paid, and owe money with no open proforma to say by when. That happens
 * when a payment is taken back. A debt that staff gave up, by withdrawing the proforma of a contract that is over, is
 * not one of them, unless a payment was taken back after that.
 */
async function countUndated(): Promise<number> {
  const contracts = await db.license.findMany({
    where: {
      basis: "PAID",
      confirmedValueMinor: { not: null },
      proformas: { none: { cancelledAt: null } },
      OR: [{ status: "ACTIVE" }, { activationOverrideReason: { not: null } }],
    },
    select: {
      status: true,
      confirmedValueMinor: true,
      payments: {
        where: { status: { in: ["CAPTURED", "REVERSED"] } },
        select: { status: true, amountMinor: true, taxDeductedMinor: true, reversedAt: true },
      },
      proformas: {
        where: { cancelledAt: { not: null }, replacedBy: null },
        select: { cancelledAt: true },
      },
    },
  });
  return contracts.filter((c) => {
    const captured = c.payments.filter((p) => p.status === "CAPTURED");
    if (owedMinor({ ...c, settledMinor: settledMinor(captured) }) === 0n) return false;
    if (c.status === "ACTIVE") return true;
    const newest = (dates: Array<Date | null>) =>
      Math.max(0, ...dates.map((d) => d?.getTime() ?? 0));
    const givenUpAt = newest(c.proformas.map((p) => p.cancelledAt));
    return givenUpAt === 0 || givenUpAt < newest(c.payments.map((p) => p.reversedAt));
  }).length;
}
