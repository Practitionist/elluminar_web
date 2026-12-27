/**
 * Document numbers: consecutive, unique within an Indian financial year and at most 16 characters
 * (CGST Rule 46(b); Rule 53 says the same of credit notes, which keep their own series). Pure and
 * free of `@/` imports, so the seed numbers its demo documents the same way.
 */

export const INVOICE_NUMBER_MAX_LENGTH = 16;

/** `PRO` numbers proformas, which are not invoices: their own series keeps the two apart at a glance. */
export type InvoiceSeriesCode = "INV" | "CN" | "PRO";

const IST_OFFSET_MS = 330 * 60_000;

/** The calendar year the financial year (April to March, in Indian time) containing `at` starts in. */
export function indianFinancialYear(at: Date): number {
  const ist = new Date(at.getTime() + IST_OFFSET_MS);
  return ist.getUTCMonth() >= 3 ? ist.getUTCFullYear() : ist.getUTCFullYear() - 1;
}

/** Midnight on 1 April in India: the first instant of that financial year. */
export function financialYearStart(financialYear: number): Date {
  return new Date(Date.UTC(financialYear, 3, 1) - IST_OFFSET_MS);
}

/** `INV-2627-000001`: the first invoice of April 2026 to March 2027. */
export function formatInvoiceNumber(
  series: InvoiceSeriesCode,
  financialYear: number,
  n: number,
): string {
  const yy = (year: number) => String(year % 100).padStart(2, "0");
  const number = `${series}-${yy(financialYear)}${yy(financialYear + 1)}-${String(n).padStart(6, "0")}`;
  if (number.length > INVOICE_NUMBER_MAX_LENGTH) {
    throw new Error(`Document number ${number} is over ${INVOICE_NUMBER_MAX_LENGTH} characters`);
  }
  return number;
}
