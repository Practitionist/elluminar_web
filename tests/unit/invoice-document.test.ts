import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import { InvoiceDocument } from "@/app/invoices/[invoiceId]/invoice-document";
import type { InvoiceDocumentData } from "@/lib/commerce/invoice-access";

const plain = {
  id: "i1",
  kind: "INVOICE",
  number: "INV-2627-000001",
  // 1 April in India, still 31 March in UTC.
  issuedAt: new Date("2026-03-31T19:00:00Z"),
  currency: "INR",
  sellerLegalName: "Test Supplier",
  sellerAddress: "1 Test Street",
  sellerCin: "U00000XX0000XXX000000",
  sellerEmail: "billing@example.test",
  sellerPhone: "+91 00000 00000",
  sellerWebsite: "example.test",
  sellerGstin: null,
  sellerStateCode: null,
  buyerName: "A Learner",
  buyerAddress: "2 Buyer Road",
  buyerGstin: null,
  placeOfSupplyStateCode: null,
  sacCode: null,
  taxableMinor: 118_000n,
  cgstMinor: 0n,
  sgstMinor: 0n,
  igstMinor: 0n,
  totalMinor: 118_000n,
  correctsInvoice: null,
  voidedAt: null,
  lines: [{ id: "l1", description: "A course", quantity: 1, taxRateBps: 0, totalMinor: 118_000n }],
} as unknown as InvoiceDocumentData;

const text = (invoice: InvoiceDocumentData) =>
  renderToStaticMarkup(createElement(InvoiceDocument, { invoice })).replace(/<[^>]*>/g, " ");

describe("the invoice document", () => {
  it("of an unregistered supplier names both parties and never mentions tax", () => {
    const page = text(plain);
    for (const shown of [
      "Invoice",
      "INV-2627-000001",
      "1 Apr 2026",
      "Test Supplier",
      "1 Test Street",
      "U00000XX0000XXX000000",
      "billing@example.test",
      "+91 00000 00000",
      "example.test",
      "A Learner",
      "2 Buyer Road",
      "A course",
      "₹1,180",
    ]) {
      expect(page).toContain(shown);
    }
    expect(page).not.toMatch(/tax|GST|SAC|bill of supply|place of supply/i);
  });

  it("of a registered supplier shows the registration, the service code and the tax", () => {
    const page = text({
      ...plain,
      kind: "TAX_INVOICE",
      sellerGstin: "29AAAAA0000A1Z5",
      sellerStateCode: "29",
      placeOfSupplyStateCode: "27",
      sacCode: "999293",
      taxableMinor: 100_000n,
      igstMinor: 18_000n,
    });
    for (const shown of ["Tax invoice", "29AAAAA0000A1Z5", "999293", "IGST", "₹180"]) {
      expect(page).toContain(shown);
    }
    expect(page).not.toContain("CGST");
  });

  it("of a credit note names the invoice it corrects", () => {
    const page = text({
      ...plain,
      kind: "CREDIT_NOTE",
      number: "CN-2627-000001",
      correctsInvoice: { number: "INV-2627-000001", issuedAt: plain.issuedAt },
    });
    expect(page).not.toMatch(/void/i);
    expect(page).toMatch(/Credit note.*For invoice INV-2627-000001 of.*Total credited/s);
  });

  it("of a credit note whose refund failed says that it is void", () => {
    const page = text({ ...plain, kind: "CREDIT_NOTE", voidedAt: new Date("2026-04-05T06:00:00Z") });
    expect(page).toContain("Void since 5 Apr 2026");
  });
});
