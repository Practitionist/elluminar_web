import type { ComplaintKind } from "@/generated/prisma/enums";

const HOUR = 3_600_000;
const IST_OFFSET = 5.5 * HOUR;

/** The same day and time of the next month in India, or that month's last day. */
export function oneMonthAfter(at: Date): Date {
  const india = new Date(at.getTime() + IST_OFFSET);
  const day = india.getUTCDate();
  india.setUTCDate(1);
  india.setUTCMonth(india.getUTCMonth() + 1);
  const lastDay = new Date(Date.UTC(india.getUTCFullYear(), india.getUTCMonth() + 1, 0)).getUTCDate();
  india.setUTCDate(Math.min(day, lastDay));
  return new Date(india.getTime() - IST_OFFSET);
}

/**
 * The legal limits for a complaint received at `at` (sources: docs/decisions/0026-consumer-rules-2027.md).
 *
 * - Any consumer complaint: acknowledged in 48 hours, resolved in one month. Consumer Protection
 *   (E-Commerce) Rules 2020, rule 4(5).
 * - A request to take something down: 24 and 36 hours. A private or faked picture, or someone posing as
 *   the person: 2 hours. An order of a court or of the government: 3 hours. IT Rules 2021, rule 3. They bind us for what other people post; we use them
 *   for everything on the site.
 */
export function complaintDeadlines(kind: ComplaintKind, at: Date) {
  const after = (hours: number) => new Date(at.getTime() + hours * HOUR);
  switch (kind) {
    case "INTIMATE_OR_IMPERSONATION":
      return { acknowledgeBy: after(2), resolveBy: after(2) };
    case "LEGAL_ORDER":
      return { acknowledgeBy: after(3), resolveBy: after(3) };
    case "CONTENT":
      return { acknowledgeBy: after(24), resolveBy: after(36) };
    default:
      return { acknowledgeBy: after(48), resolveBy: oneMonthAfter(at) };
  }
}

/** Hours count for these, so staff are emailed at once. */
export const isUrgentComplaint = (kind: ComplaintKind) =>
  kind === "CONTENT" || kind === "INTIMATE_OR_IMPERSONATION" || kind === "LEGAL_ORDER";
