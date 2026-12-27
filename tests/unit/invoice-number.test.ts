import { describe, expect, it } from "vitest";

import {
  financialYearStart,
  formatInvoiceNumber,
  indianFinancialYear,
  INVOICE_NUMBER_MAX_LENGTH,
} from "@/lib/commerce/invoice-number";

describe("the Indian financial year", () => {
  it("turns at midnight on 1 April in India, not in UTC", () => {
    expect(indianFinancialYear(new Date("2027-03-31T18:29:59.999Z"))).toBe(2026);
    expect(indianFinancialYear(new Date("2027-03-31T18:30:00.000Z"))).toBe(2027);
    expect(financialYearStart(2027).toISOString()).toBe("2027-03-31T18:30:00.000Z");
  });

  it("covers January to March with the year before", () => {
    expect(indianFinancialYear(new Date("2026-12-31T20:00:00Z"))).toBe(2026);
    expect(indianFinancialYear(new Date("2027-01-15T00:00:00Z"))).toBe(2026);
  });
});

describe("document numbers", () => {
  it("name the series, the financial year and the place in it", () => {
    expect(formatInvoiceNumber("INV", 2026, 1)).toBe("INV-2627-000001");
    expect(formatInvoiceNumber("CN", 2026, 42)).toBe("CN-2627-000042");
    // Never to be taken for an invoice.
    expect(formatInvoiceNumber("PRO", 2026, 1)).toBe("PRO-2627-000001");
    expect(formatInvoiceNumber("INV", 2099, 1)).toBe("INV-9900-000001");
  });

  it("stay within 16 characters, and refuse rather than go over", () => {
    expect(formatInvoiceNumber("INV", 2026, 9_999_999)).toHaveLength(INVOICE_NUMBER_MAX_LENGTH);
    expect(() => formatInvoiceNumber("INV", 2026, 10_000_000)).toThrow(/over 16 characters/);
  });
});
