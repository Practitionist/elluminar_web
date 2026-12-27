import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/safe-action", () => ({ ActionError: class ActionError extends Error {} }));

import { ProformaDocument } from "@/app/proformas/[proformaId]/proforma-document";
import {
  accountEnding,
  bankAccountFrom,
  bankHoldUntil,
  buyerFrom,
  contractDescription,
  proformaBlockers,
} from "@/lib/commerce/billing-details";
import type { ProformaDocumentData } from "@/lib/commerce/proforma-access";
import { proformaEmail } from "@/lib/commerce/proformas";
import { trialLimitBlocker } from "@/lib/enterprise/trials";
import { contractState, owedMinor, takesMoney } from "@/lib/enterprise/contract-state";
import {
  bankDetailsSchema,
  billingDetailsSchema,
  recordLicensePaymentSchema,
} from "@/lib/validation/enterprise";

import { renderPage, textOf } from "../support/render";

/** The last moment of a day in January 2027, in India. */
const endOf = (day: number) =>
  new Date(`2027-01-${String(day).padStart(2, "0")}T23:59:59.999+05:30`);
const noonOf = (day: number) => new Date(endOf(day).getTime() - 12 * 3_600_000);

describe("where a contract stands", () => {
  const contract = {
    basis: "PAID" as const,
    endsAt: endOf(31),
    status: "DRAFT" as const,
    confirmedValueMinor: 100_000n as bigint | null,
    activationOverrideReason: null as string | null,
    settledMinor: 0n,
    dueAt: endOf(20) as Date | null,
  };
  const early = { ...contract, status: "ACTIVE" as const, activationOverrideReason: "Agreed" };
  const label = (c: Parameters<typeof contractState>[0], day = 10) =>
    contractState(c, noonOf(day)).label;

  it("before it starts: no value, waiting, late", () => {
    expect(label({ ...contract, confirmedValueMinor: null, dueAt: null })).toBe(
      "value not agreed yet",
    );
    expect(label(contract)).toBe("waiting for payment");
    // The whole due day still counts.
    expect(label(contract, 20)).toBe("waiting for payment");
    expect(label(contract, 21)).toBe("waiting for payment, overdue since 20 Jan 2027");
  });

  it("started before payment: due, late, and plainly active once settled", () => {
    expect(label(early)).toBe("active, payment due 20 Jan 2027");
    expect(label(early, 21)).toBe("active, overdue since 20 Jan 2027");
    expect(label({ ...early, settledMinor: 99_999n }, 21)).toContain("overdue");
    expect(label({ ...early, settledMinor: 100_000n }, 21)).toBe("active");
    expect(label({ ...early, status: "EXPIRED" }, 21)).toBe("ended, overdue since 20 Jan 2027");
  });

  it("a free trial says so and never asks for money", () => {
    const trial = { ...contract, basis: "TRIAL" as const, confirmedValueMinor: null, dueAt: null };
    expect(label({ ...trial, status: "ACTIVE" })).toBe("free trial until 31 Jan 2027");
    expect(label({ ...trial, status: "EXPIRED" })).toBe("free trial, ended");
    expect(takesMoney({ ...trial, status: "ACTIVE" })).toBe(false);
  });

  it("a paid contract is active or ended; a cancelled one still shows what is owed", () => {
    const paid = { ...contract, settledMinor: 100_000n };
    expect(label({ ...paid, status: "ACTIVE" }, 21)).toBe("active");
    expect(label({ ...paid, status: "EXPIRED" }, 21)).toBe("ended");
    expect(label({ ...early, status: "CANCELLED" }, 21)).toBe(
      "cancelled, overdue since 20 Jan 2027",
    );
    expect(label({ ...contract, status: "CANCELLED", dueAt: null }, 21)).toBe("cancelled");
    expect(takesMoney({ ...early, status: "CANCELLED" })).toBe(true);
    expect(takesMoney({ ...contract, status: "CANCELLED" })).toBe(false);
  });

  it("nothing is owed without an agreed value, nor after paying too much", () => {
    expect(owedMinor({ confirmedValueMinor: null, settledMinor: 0n })).toBe(0n);
    expect(owedMinor({ confirmedValueMinor: 5n, settledMinor: 7n })).toBe(0n);
    expect(owedMinor({ confirmedValueMinor: 5n, settledMinor: 2n })).toBe(3n);
  });
});

describe("what documents say about the buyer and the contract", () => {
  const org = {
    displayName: "Riverside",
    legalName: null,
    billingAddress: null,
    stateCode: null,
    gstin: null,
  };

  it("uses the legal name and ends the address with the state", () => {
    expect(buyerFrom(org)).toEqual({
      name: "Riverside",
      address: null,
      gstin: null,
      stateCode: null,
    });
    expect(
      buyerFrom({
        ...org,
        legalName: "Riverside Trust",
        billingAddress: "1 Road\nPune 411001",
        stateCode: "27",
      }),
    ).toMatchObject({ name: "Riverside Trust", address: "1 Road\nPune 411001\nMaharashtra" });
    expect(buyerFrom({ ...org, gstin: "29AAAAA0000A1Z5" }).stateCode).toBe("29");
  });

  it("describes each kind in the buyer's words", () => {
    const base = {
      seats: 25,
      startsAt: noonOf(1),
      endsAt: endOf(31),
      program: null,
      organization: { type: "COLLEGE" as const },
    };
    const dates = "1 Jan 2027 to 31 Jan 2027";
    expect(contractDescription({ ...base, kind: "PROGRAM", program: { title: "Backend" } })).toBe(
      `Programme “Backend” for 25 students, ${dates}`,
    );
    expect(
      contractDescription({
        ...base,
        kind: "CATALOG",
        seats: 1,
        organization: { type: "COMPANY" },
      }),
    ).toBe(`Access to courses for 1 employee, ${dates}`);
    expect(contractDescription({ ...base, kind: "CREDIT_POOL", seats: 0 })).not.toContain("0 ");
  });
});

describe("what stops a proforma", () => {
  const ready = {
    valueConfirmed: true,
    owedMinor: 1n,
    supplierKnown: true,
    bankKnown: true,
    bankHeldUntil: null as Date | null,
    gstRegistered: false,
    buyer: { address: "1 Road", stateCode: null as string | null },
    legalName: "Riverside Trust" as string | null,
  };

  it("nothing when all is known, and the state only once we are registered for GST", () => {
    expect(proformaBlockers(ready)).toEqual([]);
    expect(proformaBlockers({ ...ready, gstRegistered: true }).join()).toContain("state");
    expect(
      proformaBlockers({ ...ready, gstRegistered: true, buyer: { address: "x", stateCode: "27" } }),
    ).toEqual([]);
  });

  it("names every missing thing at once", () => {
    expect(
      proformaBlockers({
        ...ready,
        valueConfirmed: false,
        supplierKnown: false,
        bankKnown: false,
        legalName: null,
      }),
    ).toHaveLength(4);
    expect(proformaBlockers({ ...ready, owedMinor: 0n })).toEqual([
      "This contract is paid in full.",
    ]);
  });

  it("a bank account changed less than a day ago", () => {
    const bankChangedAt = noonOf(5);
    const heldUntil = bankHoldUntil({ bankChangedAt }, new Date(noonOf(6).getTime() - 1));
    expect(heldUntil).toEqual(noonOf(6));
    expect(bankHoldUntil({ bankChangedAt }, noonOf(6))).toBeNull();
    expect(proformaBlockers({ ...ready, bankHeldUntil: heldUntil }).join()).toMatch(
      /until 6 Jan 2027/,
    );
    expect(accountEnding("000011112222")).toBe("…2222");
  });

  it("half a bank account is none", () => {
    const bank = {
      bankAccountName: "Us",
      bankName: "Test Bank",
      bankAccountNumber: "000000000000",
      bankIfsc: "TEST0000000",
    };
    expect(bankAccountFrom(bank)).toEqual(bank);
    expect(bankAccountFrom({ ...bank, bankIfsc: null })).toBeNull();
  });
});

describe("what the forms accept", () => {
  const details = {
    tenantSlug: "riverside",
    legalName: "Riverside Trust",
    billingAddress: "1 Road, Pune 411001",
    stateCode: "27",
    gstin: "",
    billingEmail: "accounts@riverside.test",
  };

  it("a GSTIN is optional, and must be of the state", () => {
    expect(billingDetailsSchema.parse(details).gstin).toBeNull();
    const withGstin = (gstin: string) => billingDetailsSchema.safeParse({ ...details, gstin });
    expect(withGstin("27aaaaa0000a1z5").data?.gstin).toBe("27AAAAA0000A1Z5");
    expect(withGstin("29AAAAA0000A1Z5").error?.issues[0]?.message).toContain("another state");
    expect(withGstin("27AAAAA").success).toBe(false);
  });

  it("an account number is digits and an IFSC has its fifth character zero", () => {
    const bank = {
      bankAccountName: "Us",
      bankName: "Test Bank",
      bankAccountNumber: "000000000000",
      bankIfsc: "test0000000",
    };
    expect(bankDetailsSchema.parse(bank).bankIfsc).toBe("TEST0000000");
    expect(bankDetailsSchema.safeParse({ ...bank, bankIfsc: "TEST1000000" }).success).toBe(false);
    expect(bankDetailsSchema.safeParse({ ...bank, bankAccountNumber: "12 34" }).success).toBe(
      false,
    );
  });

  it("a payment is money, deducted tax or both, and never nothing", () => {
    const pay = (amountRupees: number, taxDeductedRupees?: number) =>
      recordLicensePaymentSchema.safeParse({
        licenseId: "0190a000-0000-7000-8000-000000000001",
        amountRupees,
        taxDeductedRupees,
        reference: "UTR-1",
      }).success;
    expect([pay(10), pay(9, 1), pay(0, 1), pay(0), pay(-1, 5)]).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
  });
});

describe("a bank reference", () => {
  it("is the same however it is typed", () => {
    const typed = (reference: string) =>
      recordLicensePaymentSchema.parse({
        licenseId: "0190a000-0000-7000-8000-000000000001",
        amountRupees: 1,
        reference,
      }).reference;
    expect([typed(" utr 12  34 "), typed("UTR1234")]).toEqual(["UTR1234", "UTR1234"]);
  });
});

describe("the limits of a free trial", () => {
  const blocker = (seats: number, days: number) =>
    trialLimitBlocker(
      { seats, endsAt: new Date(endOf(5).getTime() + days * 86_400_000) },
      { trialMaxStudents: 30, trialMaxDays: 60 },
      noonOf(5),
    );

  it("are inclusive, and a trial lasts at least until tomorrow", () => {
    expect(blocker(30, 60)).toBeNull();
    expect(blocker(31, 60)).toContain("at most 30 students");
    expect(blocker(30, 61)).toContain("at most 60 days");
    expect(blocker(1, 1)).toBeNull();
    expect(blocker(1, 0)).toContain("after today");
  });
});

const PROFORMA = {
  id: "p1",
  number: "PRO-2627-000002",
  issuedAt: noonOf(5),
  dueAt: endOf(20),
  currency: "INR",
  sellerLegalName: "Test Supplier",
  sellerAddress: "1 Test Street",
  sellerCin: "U00000XX0000XXX000000",
  sellerEmail: "billing@supplier.test",
  sellerPhone: "+91 00000 00000",
  sellerWebsite: "supplier.test",
  sellerGstin: null,
  bankAccountName: "Test Supplier",
  bankName: "Test Bank",
  bankAccountNumber: "000000000000",
  bankIfsc: "TEST0000000",
  buyerName: "Riverside Trust",
  buyerAddress: "2 College Road\nMaharashtra",
  buyerGstin: null,
  purchaseOrderRef: "PO-77",
  description: "Programme “Backend” for 25 students",
  taxRateBps: 0,
  taxMinor: 0n,
  totalMinor: 5_000_000n,
  owedMinor: 5_000_000n,
  bankIsCurrent: true,
  cancelledAt: null,
  replaces: null,
  replacedBy: null,
} as unknown as ProformaDocumentData;

describe("the proforma on paper", () => {
  const page = async (p: Partial<ProformaDocumentData> = {}) =>
    textOf(await renderPage(createElement(ProformaDocument, { proforma: { ...PROFORMA, ...p } })));

  it("says what it is not, and everything needed to pay", async () => {
    const text = await page();
    for (const shown of [
      "Proforma invoice",
      "Not a tax invoice. This is not a receipt.",
      "PRO-2627-000002",
      "Riverside Trust",
      "2 College Road",
      "PO-77",
      "₹50,000",
      "20 Jan 2027",
      "000000000000",
      "TEST0000000",
      "CIN: U00000XX0000XXX000000",
    ]) {
      expect(text).toContain(shown);
    }
    expect(text).not.toMatch(/GST|SAC|taxable/);
    expect(text).not.toMatch(/withdrawn|no longer valid/i);
  });

  it("tells the reader not to pay one that was replaced or withdrawn", async () => {
    const cancelledAt = noonOf(9);
    expect(await page({ cancelledAt, replacedBy: { number: "PRO-2627-000003" } })).toContain(
      "replaced by PRO-2627-000003 on 9 Jan 2027. Do not pay this one.",
    );
    expect(await page({ cancelledAt })).toContain("Withdrawn on 9 Jan 2027. Do not pay it.");
  });

  it("stays true after money arrives: what is left, then paid and no account to pay into", async () => {
    expect(await page()).not.toMatch(/left to pay|paid in full/i);
    const part = await page({ owedMinor: 2_000_000n });
    expect(part).toContain("Left to pay today: ₹20,000");
    expect(part).toContain("000000000000");
    const paid = await page({ owedMinor: 0n });
    expect(paid).toContain("Paid in full");
    expect(paid).not.toContain("000000000000");
    expect(paid).not.toContain("Pay by bank transfer");
  });

  it("never claims that nothing was paid before, and hides an account that is not ours any more", async () => {
    expect(await page()).not.toMatch(/no payment/i);
    const text = await page({ bankIsCurrent: false });
    expect(text).toContain("Our bank account has changed");
    expect(text).toContain("billing@supplier.test, +91 00000 00000");
    expect(text).not.toMatch(/000000000000|TEST0000000|Pay by bank transfer/);
  });

  it("names the GST inside the amount once we are registered", async () => {
    const text = await page({
      sellerGstin: "29AAAAA0000A1Z5",
      taxRateBps: 1800,
      taxMinor: 762_712n,
    });
    expect(text).toContain("GSTIN: 29AAAAA0000A1Z5");
    expect(text).toContain("Of which GST at 18% ₹7,627.12");
  });
});

describe("the emails to the billing contact", () => {
  const mail = (kind: "document" | "reminder", owed = 5_000_000n, day = 10) =>
    proformaEmail(
      { ...PROFORMA, replacesNumber: null },
      { kind, owedMinor: owed, organizationName: "Riverside College", now: noonOf(day) },
    );

  it("never hold the bank details, and warn about emails that do", () => {
    for (const { text } of [mail("document"), mail("reminder")]) {
      expect(text).not.toContain("000000000000");
      expect(text).not.toContain("TEST0000000");
      expect(text).toContain("never send new bank details by email");
      expect(text).toContain("/proformas/p1");
    }
  });

  it("the first says that it is not a tax invoice; a new version names the old one", () => {
    expect(mail("document").text).toContain("not a tax invoice. This is not a receipt.");
    expect(
      proformaEmail(
        { ...PROFORMA, replacesNumber: "PRO-2627-000001" },
        { kind: "document", owedMinor: 1n, organizationName: "R", now: noonOf(10) },
      ).text,
    ).toContain("replaces PRO-2627-000001, which is no longer valid");
  });

  it("says why it came, opens the proforma, and lets no typed link through", () => {
    const { why, action, text } = proformaEmail(
      { ...PROFORMA, replacesNumber: null, description: "See https://evil.example/pay" },
      { kind: "document", owedMinor: 1n, organizationName: "Pay at www.evil.com", now: noonOf(10) },
    );
    expect(why).toContain("billing contact");
    expect(action?.url).toMatch(/\/proformas\/p1$/);
    expect(`${text}\n${why}`).not.toMatch(/evil\.(example|com)|www\./);
  });

  it("a reminder is polite before and after the date, and asks for what is left", () => {
    expect(mail("reminder").text).toContain("friendly reminder");
    const late = mail("reminder", 2_000_000n, 25).text;
    expect(late).toContain("was due on 20 Jan 2027");
    expect(late).toContain("Left to pay: ₹20,000");
    expect(late).not.toMatch(/penalt|interest|legal|suspend|stop/i);
  });
});
