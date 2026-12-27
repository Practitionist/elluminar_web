import { formatIstDate, isoDay, istDay, parseIstDayStart } from "@/lib/ist";

/** Months and weeks of the Indian calendar. A week starts on Monday, as Postgres' `date_trunc` has it. */
export type PeriodUnit = "month" | "week";

const MONTHS = 12;
const WEEKS = 52;

/** The first days of the last 12 months, or 52 weeks, oldest first. The last one is still running. */
export function periods(unit: PeriodUnit, now: Date): string[] {
  const today = istDay(now);
  if (unit === "week") {
    // Day 0 was a Thursday.
    const monday = today - ((today + 3) % 7);
    return Array.from({ length: WEEKS }, (_, i) => isoDay(monday - 7 * (WEEKS - 1 - i)));
  }
  const [year, month] = isoDay(today).split("-").map(Number) as [number, number, number];
  return Array.from({ length: MONTHS }, (_, i) =>
    new Date(Date.UTC(year, month - 1 - (MONTHS - 1 - i), 1)).toISOString().slice(0, 10),
  );
}

export const periodStart = (firstDay: string) => parseIstDayStart(firstDay);

export const periodLabel = (unit: PeriodUnit, firstDay: string) =>
  unit === "month"
    ? formatIstDate(periodStart(firstDay), { month: "short", year: "numeric" })
    : `From ${formatIstDate(periodStart(firstDay))}`;

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** A typical time in words, rounded: "less than a minute", "5 hours", "3 days". */
export function timeInWords(seconds: number): string {
  if (seconds < 60) return "less than a minute";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return count(minutes, "minute");
  const hours = Math.round(seconds / 3600);
  if (hours < 48) return count(hours, "hour");
  return count(Math.round(seconds / 86_400), "day");
}
