import { describe, expect, it, vi } from "vitest";

import { saveBankDetails, saveBillingDetails, savePurchaseOrder } from "@/actions/billing";
import {
  activateLicense,
  cancelLicense,
  confirmLicenseValue,
  recordLicensePayment,
  reverseLicensePayment,
} from "@/actions/license";
import {
  cancelContractProforma,
  issueContractProforma,
  remindAboutContractProforma,
  sendContractProforma,
} from "@/actions/proforma";
import { importRoster } from "@/actions/roster";
import { reviewTenant } from "@/actions/tenant";
import AdminContractPage from "@/app/(admin)/admin/licenses/[licenseId]/page";
import LicensePage from "@/app/(org)/org/[tenantSlug]/licenses/[licenseId]/page";
import SettingsPage from "@/app/(org)/org/[tenantSlug]/settings/page";
import { findReadableProforma } from "@/lib/commerce/proforma-access";
import { financialYearTurnoverMinor } from "@/lib/commerce/turnover";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { remindAboutContractPayments } from "@/lib/enterprise/contract-payments";
import { activateSeatsForUser } from "@/lib/enterprise/roster";

import { renderPage, textOf } from "../support/render";
import { databaseMessage } from "./support/database-error";
import {
  createTenant,
  createUser,
  proformaFor,
  TEST_BANK,
  unregisterSupplier,
} from "./support/fixtures";
import { actAs } from "./support/session";

/** A college's contract from the request for payment to the money, and what happens when the money is late. */

const DAY = 86_400_000;
const inDays = (days: number) => new Date(Date.now() + days * DAY);
const REASON = "They pay in April; the term starts now.";

async function contract(data: Record<string, unknown> = {}) {
  const { tenant, owner } = await createTenant({ type: "COLLEGE" });
  const staff = await createUser({ role: "admin" });
  const license = await db.license.create({
    data: {
      organizationId: tenant.id,
      kind: "CATALOG",
      scopeAll: true,
      seats: 5,
      startsAt: inDays(-1),
      endsAt: inDays(60),
      status: "DRAFT",
      ...data,
    },
  });
  const now = () => db.license.findUniqueOrThrow({ where: { id: license.id } });
  const pay = (amountRupees: number, reference: string, more: Record<string, unknown> = {}) =>
    recordLicensePayment({ licenseId: license.id, amountRupees, reference, ...more });
  return { tenant, owner, staff, license, now, pay, slug: tenant.slug };
}

/** The same with a proforma of Rs 1,000, started before payment. */
async function started(dueAt = inDays(10)) {
  const c = await contract();
  const proforma = await proformaFor(c.license.id, { dueAt });
  actAs(c.staff);
  const result = await activateLicense({ licenseId: c.license.id, reason: REASON });
  expect(result?.serverError).toBeUndefined();
  return { ...c, proforma };
}

const open = (licenseId: string) =>
  db.proforma.findFirst({ where: { licenseId: licenseId, cancelledAt: null } });

describe("a proforma", () => {
  it("is final: only a new version changes it, and the database refuses anything else", async () => {
    await unregisterSupplier();
    const { license, staff, tenant } = await contract();
    const first = await proformaFor(license.id);
    expect(first).toMatchObject({
      sellerGstin: null,
      taxMinor: 0n,
      buyerGstin: null,
      totalMinor: 100_000n,
    });

    for (const change of [
      db.proforma.update({ where: { id: first.id }, data: { totalMinor: 1n } }),
      db.proforma.update({ where: { id: first.id }, data: { bankAccountNumber: "111111111111" } }),
      db.proforma.delete({ where: { id: first.id } }),
    ]) {
      await expect(change).rejects.toSatisfy((err) => /not allowed/.test(databaseMessage(err)));
    }

    // New details reach new documents only.
    await db.organization.update({
      where: { id: tenant.id },
      data: { legalName: "Renamed Trust" },
    });
    actAs(staff);
    const issued = await issueContractProforma({
      licenseId: license.id,
      dueAt: inDays(20),
      replacesId: first.id,
    });
    expect(issued?.serverError).toBeUndefined();
    const [old, second] = await db.proforma.findMany({ orderBy: { number: "asc" } });
    expect(old).toMatchObject({ buyerName: "Test Buyer Trust", cancelledAt: expect.any(Date) });
    expect(second).toMatchObject({
      buyerName: "Renamed Trust",
      replacesId: first.id,
      cancelledAt: null,
    });
    await expect(
      db.proforma.update({ where: { id: first.id }, data: { cancelledAt: null } }),
    ).rejects.toSatisfy((err) => /not allowed/.test(databaseMessage(err)));
  });

  it("two people issuing at once leave one open", async () => {
    const { license, staff } = await contract();
    const first = await proformaFor(license.id);
    actAs(staff);
    const issue = () =>
      issueContractProforma({ licenseId: license.id, dueAt: inDays(5), replacesId: first.id });
    const results = await Promise.all([issue(), issue()]);
    expect(results.filter((r) => r?.data)).toHaveLength(1);
    expect(results.find((r) => r?.serverError)?.serverError).toContain("changed meanwhile");
    expect(await db.proforma.count({ where: { cancelledAt: null } })).toBe(1);
    // The one that lost gave its number back.
    expect(await db.proforma.count()).toBe(2);
  });

  it("asks for what is left after a part payment, with the GST inside it once we are registered", async () => {
    const { license, staff, pay } = await contract();
    const first = await proformaFor(license.id, { valueMinor: 236_000n });
    expect(first).toMatchObject({ taxRateBps: 1800, taxMinor: 36_000n, totalMinor: 236_000n });
    actAs(staff);
    expect((await pay(1_180, "UTR-1"))?.data?.activated).toBe(false);
    await issueContractProforma({ licenseId: license.id, dueAt: inDays(5), replacesId: first.id });
    const second = await open(license.id);
    expect(second).toMatchObject({ totalMinor: 118_000n, taxMinor: 18_000n });
    expect(second!.description).toContain("what is left to pay");
  });

  it("holds the agreed value: a new value needs the old proforma withdrawn", async () => {
    const { license, staff, now } = await contract();
    const proforma = await proformaFor(license.id);
    actAs(staff);
    const confirm = () => confirmLicenseValue({ licenseId: license.id, valueRupees: 900 });
    expect((await confirm())?.serverError).toContain("Withdraw it first");
    expect((await now()).confirmedValueMinor).toBe(100_000n);
    await cancelContractProforma({ proformaId: proforma.id });
    expect((await cancelContractProforma({ proformaId: proforma.id }))?.serverError).toContain(
      "already cancelled",
    );
    expect((await confirm())?.serverError).toBeUndefined();
  });

  it("is read by staff and the college's owner and admins, and nobody else", async () => {
    const { tenant, owner, staff, license } = await contract();
    const { id } = await proformaFor(license.id);
    const member = await createUser();
    const admin = await createUser();
    for (const [user, role] of [
      [member, "ORG_STUDENT"],
      [admin, "ORG_ADMIN"],
    ] as const) {
      await db.membership.create({ data: { organizationId: tenant.id, userId: user.id, role } });
    }
    const reads = async (user: { id: string }, isStaff = false) =>
      (await findReadableProforma(id, { userId: user.id, isStaff })) !== null;
    expect(await reads(owner)).toBe(true);
    expect(await reads(admin)).toBe(true);
    expect(await reads(staff, true)).toBe(true);
    expect(await reads(member)).toBe(false);
    expect(await reads((await createTenant({ type: "COLLEGE" })).owner)).toBe(false);
  });

  it("is issued, withdrawn and emailed by staff only", async () => {
    const { owner, license } = await contract();
    const { id: proformaId } = await proformaFor(license.id);
    actAs(owner);
    for (const refused of [
      await issueContractProforma({
        licenseId: license.id,
        dueAt: inDays(5),
        replacesId: proformaId,
      }),
      await cancelContractProforma({ proformaId }),
      await sendContractProforma({ proformaId }),
      await remindAboutContractProforma({ proformaId }),
      await saveBankDetails(TEST_BANK),
    ]) {
      expect(refused?.serverError).toBe("Admin access required.");
    }
  });
});

describe("the emails to the billing contact", () => {
  it("go out once per click that means it, and never by themselves", async () => {
    const { license, staff } = await contract();
    const { id: proformaId } = await proformaFor(license.id);
    const mails = () =>
      vi.mocked(sendEmail).mock.calls.filter(([m]) => m.to === "accounts@buyer.test");
    vi.mocked(sendEmail).mockClear();
    actAs(staff);

    expect((await remindAboutContractProforma({ proformaId }))?.serverError).toContain(
      "Send the proforma first",
    );
    // A failure says so and leaves it unsent; the next try carries the same key.
    vi.mocked(sendEmail).mockRejectedValueOnce(new Error("down"));
    expect((await sendContractProforma({ proformaId }))?.serverError).toContain(
      "could not be sent",
    );
    expect((await open(license.id))!.sentAt).toBeNull();
    expect((await sendContractProforma({ proformaId }))?.serverError).toBeUndefined();
    const keys = mails().map(([, retry]) => retry?.key);
    expect(keys).toEqual([`proforma/${proformaId}/document`, `proforma/${proformaId}/document`]);
    expect((await sendContractProforma({ proformaId }))?.serverError).toContain("Already sent");
    expect(mails()).toHaveLength(2);

    expect((await remindAboutContractProforma({ proformaId }))?.serverError).toBeUndefined();
    expect((await remindAboutContractProforma({ proformaId }))?.serverError).toContain(
      "Already sent",
    );
    expect(mails()).toHaveLength(3);
    await remindAboutContractPayments(inDays(30));
    expect(mails()).toHaveLength(3);
  });

  it("are not claimed as sent when delivery is held back", async () => {
    const { license, staff } = await contract();
    const { id: proformaId } = await proformaFor(license.id);
    vi.mocked(sendEmail).mockResolvedValueOnce({ id: "held" });
    actAs(staff);
    expect((await sendContractProforma({ proformaId }))?.serverError).toContain("nothing was sent");
    expect((await open(license.id))!.sentAt).toBeNull();
  });
});

describe("a contract that starts before it is paid", () => {
  it("needs a proforma whose date is still ahead; until then nobody gets in", async () => {
    const { license, staff, owner, tenant, slug, now } = await contract({
      confirmedValueMinor: 100_000n,
    });
    const student = await createUser();
    await db.membership.create({
      data: { organizationId: tenant.id, userId: student.id, role: "ORG_STUDENT" },
    });
    const start = () => activateLicense({ licenseId: license.id, reason: REASON });
    const importOne = () =>
      importRoster({
        tenantSlug: slug,
        licenseId: license.id,
        csv: student.email,
        allAdults: true,
      });

    actAs(staff);
    expect((await start())?.serverError).toContain("Issue a proforma first");
    const first = await proformaFor(license.id, { dueAt: new Date(Date.now() + 1500) });
    await new Promise((resolve) => setTimeout(resolve, 1600));
    expect((await start())?.serverError).toContain("has passed");
    expect((await now()).status).toBe("DRAFT");
    actAs(owner);
    expect((await importOne())?.serverError).toContain("isn't active yet");

    actAs(staff);
    await issueContractProforma({ licenseId: license.id, dueAt: inDays(9), replacesId: first.id });
    expect((await start())?.serverError).toBeUndefined();
    actAs(owner);
    expect((await importOne())?.data).toMatchObject({ invited: 1 });
    await activateSeatsForUser(student.id, student.email);
    expect(await db.licenseSeat.count({ where: { status: "ACTIVATED" } })).toBe(1);
  });

  it("keeps a due date: its proforma can be replaced, not withdrawn", async () => {
    const { proforma, license } = await started();
    expect((await cancelContractProforma({ proformaId: proforma.id }))?.serverError).toContain(
      "can't be withdrawn",
    );
    const later = await issueContractProforma({
      licenseId: license.id,
      dueAt: inDays(30),
      replacesId: proforma.id,
    });
    expect(later?.serverError).toBeUndefined();
  });

  it("staff hear before the date and when it is late, in one notice; the students keep going", async () => {
    const { staff, now, pay } = await started();
    const other = await contract();
    await proformaFor(other.license.id, { dueAt: inDays(15) });
    const notices = () =>
      db.notification.findMany({
        where: { userId: staff.id, title: { startsWith: "Contract payments" } },
        orderBy: { createdAt: "asc" },
      });

    await remindAboutContractPayments(inDays(1));
    expect(await notices()).toHaveLength(0);
    await remindAboutContractPayments(inDays(5));
    await remindAboutContractPayments(inDays(5));
    expect((await notices()).map((n) => n.title)).toEqual(["Contract payments are due soon"]);
    expect(await remindAboutContractPayments(inDays(12))).toEqual({
      contractPaymentsLate: 1,
      contractPaymentsDueSoon: 1,
      contractPaymentsUndated: 0,
    });
    const late = (await notices()).at(-1)!;
    expect(late.title).toBe("Contract payments are late");
    expect(late.body).toMatch(
      /Late: 1\..*Started before payment: 1\..*Due in the next 7 days: 1\./,
    );
    expect((await now()).status).toBe("ACTIVE");

    actAs(staff);
    await pay(1_000, "UTR-LATE");
    expect(await remindAboutContractPayments(inDays(12))).toMatchObject({
      contractPaymentsLate: 0,
    });
  });

  it("still takes its money after it ended or was cancelled, and does not come back", async () => {
    for (const status of ["EXPIRED", "CANCELLED"] as const) {
      const { license, pay, now } = await started();
      await db.license.update({ where: { id: license.id }, data: { status } });
      expect((await pay(1_000, `UTR-${status}`))?.serverError).toBeUndefined();
      expect((await now()).status).toBe(status);
      expect(await db.invoice.count({ where: { licenseId: license.id } })).toBe(1);
    }
  });

  it("only staff can cancel it, and its debt stays until they give it up", async () => {
    const { license, slug, now, owner, staff, proforma } = await started();
    const cancel = () => cancelLicense({ tenantSlug: slug, licenseId: license.id });
    actAs(owner);
    expect((await cancel())?.serverError).toContain("only we can cancel it");
    expect((await now()).status).toBe("ACTIVE");

    actAs(staff);
    expect((await cancel())?.serverError).toBeUndefined();
    expect((await now()).status).toBe("CANCELLED");
    expect((await open(license.id))?.id).toBe(proforma.id);
    expect(await remindAboutContractPayments(inDays(12))).toMatchObject({
      contractPaymentsLate: 1,
    });
    // An old debt is mentioned weekly and not daily.
    const told = () =>
      db.notification.count({
        where: { userId: staff.id, title: "Contract payments are late" },
      });
    await db.notification.deleteMany();
    await remindAboutContractPayments(inDays(60));
    await db.notification.updateMany({ data: { createdAt: inDays(60) } });
    await remindAboutContractPayments(inDays(62));
    expect(await told()).toBe(1);
    await remindAboutContractPayments(inDays(67));
    expect(await told()).toBe(2);

    const givenUp = await cancelContractProforma({ proformaId: proforma.id });
    expect(givenUp?.serverError).toBeUndefined();
    expect(await remindAboutContractPayments(inDays(70))).toMatchObject({
      contractPaymentsLate: 0,
    });
    const entry = await db.auditLog.findFirstOrThrow({ where: { action: "license.cancelled" } });
    expect(entry.actorKind).toBe("ADMIN");
  });

  it("cancelling one that never started withdraws its proforma, by the college too", async () => {
    const { license, slug, owner } = await contract();
    await proformaFor(license.id);
    actAs(owner);
    const cancelled = await cancelLicense({ tenantSlug: slug, licenseId: license.id });
    expect(cancelled?.serverError).toBeUndefined();
    expect(await open(license.id)).toBeNull();
  });

  it("cancelling a paid one leaves its proforma as it was", async () => {
    const { license, slug, pay } = await started();
    await pay(1_000, "UTR-1");
    await cancelLicense({ tenantSlug: slug, licenseId: license.id });
    expect(await open(license.id)).not.toBeNull();
  });
});

describe("recording what arrived", () => {
  it("income tax the college deducted settles the contract, and is never booked as cash", async () => {
    await unregisterSupplier();
    const { license, staff, pay } = await contract();
    await proformaFor(license.id);
    actAs(staff);
    const before = await financialYearTurnoverMinor(new Date());
    expect((await pay(900, "UTR-1", { taxDeductedRupees: 100 }))?.data?.activated).toBe(true);

    expect(await db.payment.findFirstOrThrow()).toMatchObject({
      amountMinor: 90_000n,
      taxDeductedMinor: 10_000n,
    });
    const entries = await db.ledgerEntry.findMany({ include: { account: true } });
    expect(entries.map((e) => [e.account.kind, e.direction, e.amountMinor]).sort()).toEqual([
      ["GATEWAY_CLEARING", "DEBIT", 90_000n],
      ["PLATFORM_REVENUE", "CREDIT", 100_000n],
      ["TAX_DEDUCTED", "DEBIT", 10_000n],
    ]);
    expect((await db.invoice.findFirstOrThrow()).totalMinor).toBe(100_000n);
    expect((await financialYearTurnoverMinor(new Date())) - before).toBe(100_000n);
  });

  it("only a contract payment can carry deducted tax", async () => {
    const buyer = await createUser();
    const order = await db.order.create({
      data: { userId: buyer.id, billingName: buyer.name, billingEmail: buyer.email },
    });
    await expect(
      db.payment.create({
        data: {
          orderId: order.id,
          provider: "RAZORPAY",
          mode: "TEST",
          amountMinor: 100n,
          taxDeductedMinor: 1n,
        },
      }),
    ).rejects.toThrow(/payments_tax_deducted_on_contracts/);
  });

  it("more than what is left needs a second look", async () => {
    const { license, staff, pay } = await contract();
    await proformaFor(license.id);
    actAs(staff);
    const typo = await pay(10_000, "UTR-1");
    expect(typo?.serverError).toContain("more than the ₹1,000 left to pay");
    expect(await db.payment.count()).toBe(0);
    expect((await pay(10_000, "UTR-1", { acceptExcess: true }))?.data?.activated).toBe(true);
  });

  it("once we are registered for GST, waits for the college's state instead of losing the invoice", async () => {
    const { owner, staff, pay, slug } = await contract();
    actAs(staff);
    expect((await pay(10, "UTR-1"))?.serverError).toContain("Add the state");
    expect(await db.payment.count()).toBe(0);
    actAs(owner);
    await saveBillingDetails({
      tenantSlug: slug,
      legalName: "Riverside Trust",
      billingAddress: "2 College Road, Riverside 000000",
      stateCode: "27",
      gstin: "27AAAAA0000A1Z5",
      billingEmail: "accounts@riverside.test",
    });
    actAs(staff);
    expect((await pay(10, "UTR-1"))?.serverError).toBeUndefined();
    expect(await db.invoice.findFirstOrThrow()).toMatchObject({
      kind: "TAX_INVOICE",
      buyerName: "Riverside Trust",
      buyerGstin: "27AAAAA0000A1Z5",
      placeOfSupplyStateCode: "27",
    });
  });
});

describe("billing details", () => {
  it("are changed by the owner or staff, not by an admin or another college", async () => {
    const { tenant, slug, license, owner, staff } = await contract();
    const admin = await createUser();
    await db.membership.create({
      data: { organizationId: tenant.id, userId: admin.id, role: "ORG_ADMIN" },
    });
    const other = await contract();
    const save = (legalName: string) =>
      saveBillingDetails({
        tenantSlug: slug,
        legalName,
        billingAddress: "2 College Road, Riverside 000000",
        stateCode: "27",
        gstin: "",
        billingEmail: "accounts@riverside.test",
      });
    for (const user of [admin, other.owner]) {
      actAs(user);
      expect((await save("Hijacked"))?.serverError).toBeTruthy();
    }
    for (const [user, name] of [
      [owner, "By Owner"],
      [staff, "By Staff"],
    ] as const) {
      actAs(user);
      expect((await save(name))?.serverError).toBeUndefined();
    }
    expect((await db.organization.findUniqueOrThrow({ where: { id: tenant.id } })).legalName).toBe(
      "By Staff",
    );
    // The permanent log names the fields, not what was typed.
    const log = await db.auditLogChange.findMany();
    expect(JSON.stringify(log)).not.toMatch(/By Owner|College Road|accounts@/);

    actAs(other.owner);
    const foreign = await savePurchaseOrder({
      tenantSlug: other.slug,
      licenseId: license.id,
      purchaseOrderRef: "X",
    });
    expect(foreign?.serverError).toContain("Contract not found");
  });

  it("our bank account is whole or absent, and every change is told to all staff", async () => {
    await expect(
      db.platformSettings.update({ where: { id: 1 }, data: { bankName: "Half" } }),
    ).rejects.toThrow(/platform_settings_bank_complete/);
    const staff = await createUser({ role: "admin" });
    const colleague = await createUser({ role: "admin" });
    actAs(staff);
    vi.mocked(sendEmail).mockClear();
    await saveBankDetails(TEST_BANK);
    await saveBankDetails(TEST_BANK); // nothing changed
    await saveBankDetails({ ...TEST_BANK, bankAccountNumber: "111111112222" });
    const notices = await db.notification.findMany({
      where: { userId: colleague.id },
      orderBy: { createdAt: "asc" },
    });
    expect(notices.map((n) => n.body)).toEqual([
      expect.stringContaining("was not set and is now ending in …0000"),
      expect.stringContaining("was ending in …0000 and is now ending in …2222"),
    ]);
    const mails = vi.mocked(sendEmail).mock.calls.map(([m]) => m);
    expect(mails.map((m) => m.to).sort()).toEqual(
      [staff.email, staff.email, colleague.email, colleague.email].sort(),
    );
    const log = await db.auditLogChange.findMany();
    const everything = JSON.stringify([mails, notices.map((n) => n.body), log]);
    expect(everything).not.toContain(TEST_BANK.bankAccountNumber);
    expect(everything).not.toContain("111111112222");
    const endings = log.filter((c) => c.field === "bankAccountEnding");
    expect(endings.map((c) => [c.before, c.after]).sort()).toEqual([
      [null, "…0000"],
      ["…0000", "…2222"],
    ]);
  });
});

describe("after our bank account changed", () => {
  const OTHER = { ...TEST_BANK, bankAccountNumber: "999999999999" };

  it("nothing is issued or emailed for a day, and an older proforma never again", async () => {
    const { license, staff } = await contract();
    const first = await proformaFor(license.id);
    actAs(staff);
    vi.mocked(sendEmail).mockClear();
    await saveBankDetails(OTHER);
    const issue = () =>
      issueContractProforma({ licenseId: license.id, dueAt: inDays(9), replacesId: first.id });
    const toBuyer = () =>
      vi.mocked(sendEmail).mock.calls.filter(([m]) => m.to === "accounts@buyer.test").length;
    for (const refused of [await issue(), await sendContractProforma({ proformaId: first.id })]) {
      expect(refused?.serverError).toMatch(/For safety no proforma .* until .* IST/);
    }
    // Changing it back starts the day again.
    await saveBankDetails(TEST_BANK);
    expect((await issue())?.serverError).toContain("For safety");

    await saveBankDetails(OTHER);
    await db.platformSettings.update({ where: { id: 1 }, data: { bankChangedAt: inDays(-1) } });
    expect((await sendContractProforma({ proformaId: first.id }))?.serverError).toContain(
      "another bank account",
    );
    expect(toBuyer()).toBe(0);
    const second = await issue();
    expect(second?.serverError).toBeUndefined();
    await sendContractProforma({ proformaId: second!.data!.proformaId });
    expect(toBuyer()).toBe(1);
  });

  it("a running contract's older proforma hides the account, and can be replaced after the day", async () => {
    const { license, owner, proforma } = await started();
    await saveBankDetails(OTHER);
    const read = (id: string) => findReadableProforma(id, { userId: owner.id, isStaff: false });
    expect((await read(proforma.id))?.bankIsCurrent).toBe(false);
    await db.platformSettings.update({ where: { id: 1 }, data: { bankChangedAt: inDays(-1) } });
    const replaced = await issueContractProforma({
      licenseId: license.id,
      dueAt: inDays(9),
      replacesId: proforma.id,
    });
    expect(replaced?.serverError).toBeUndefined();
    expect((await read(replaced!.data!.proformaId))?.bankIsCurrent).toBe(true);
  });

  it("a corrected address gets the email at once", async () => {
    const { license, staff, slug } = await contract();
    const { id: proformaId } = await proformaFor(license.id);
    actAs(staff);
    await sendContractProforma({ proformaId });
    await saveBillingDetails({
      tenantSlug: slug,
      legalName: "Test Buyer Trust",
      billingAddress: "2 Buyer Road, Test City 000000",
      stateCode: "27",
      gstin: "",
      billingEmail: "right@buyer.test",
    });
    vi.mocked(sendEmail).mockClear();
    expect((await sendContractProforma({ proformaId }))?.serverError).toBeUndefined();
    expect(vi.mocked(sendEmail).mock.calls.map(([m]) => m.to)).toEqual(["right@buyer.test"]);
    expect((await sendContractProforma({ proformaId }))?.serverError).toContain("Already sent");
  });
});

describe("a college that is suspended", () => {
  it("reads its proforma and can pay, and starts only when it is approved again", async () => {
    const { tenant, owner, staff, license, now, pay } = await contract();
    const { id } = await proformaFor(license.id);
    actAs(staff);
    await reviewTenant({ tenantId: tenant.id, side: "buy", decision: "SUSPENDED", reason: "Nobody answers our letters." });
    expect(await findReadableProforma(id, { userId: owner.id, isStaff: false })).toMatchObject({
      owedMinor: 100_000n,
    });
    expect((await pay(1_000, "UTR-1"))?.data?.activated).toBe(false);
    expect((await now()).status).toBe("DRAFT");
    expect(await db.invoice.count()).toBe(1);
    await reviewTenant({ tenantId: tenant.id, side: "buy", decision: "APPROVED" });
    expect((await now()).status).toBe("ACTIVE");
  });
});

describe("a payment recorded by mistake", () => {
  const WHY = "Typed on the wrong contract.";
  /** Debits less credits of every account. */
  const balances = async () => {
    const entries = await db.ledgerEntry.findMany({ include: { account: true } });
    const sums: Record<string, bigint> = {};
    for (const { account, direction, amountMinor } of entries) {
      const signed = direction === "DEBIT" ? amountMinor : -amountMinor;
      sums[account.kind] = (sums[account.kind] ?? 0n) + signed;
    }
    return sums;
  };

  it("is reversed once, with a credit note, and its reference can be used again", async () => {
    const { license, staff, now, pay } = await contract();
    await proformaFor(license.id);
    actAs(staff);
    expect((await pay(900, "utr 77", { taxDeductedRupees: 100 }))?.data?.activated).toBe(true);
    const payment = await db.payment.findFirstOrThrow();
    expect(payment.providerPaymentRef).toBe("UTR77");
    const undo = () => reverseLicensePayment({ paymentId: payment.id, reason: WHY });
    const both = await Promise.all([undo(), undo()]);
    expect(both.filter((r) => r?.data?.outcome === "WAITS_FOR_PAYMENT")).toHaveLength(1);
    expect(both.find((r) => r?.serverError)?.serverError).toContain("already taken back");

    expect(Object.values(await balances()).every((sum) => sum === 0n)).toBe(true);
    const posted = await db.ledgerTransaction.findMany({ where: { paymentId: payment.id } });
    expect(posted.map((t) => t.kind).sort()).toEqual(["CONTRACT_PAYMENT", "CONTRACT_PAYMENT_REVERSAL"]);
    const [invoice, note] = await db.invoice.findMany({ orderBy: { createdAt: "asc" } });
    expect(note).toMatchObject({
      kind: "CREDIT_NOTE",
      isReversal: true,
      correctsInvoiceId: invoice!.id,
      totalMinor: 100_000n,
    });
    expect(await now()).toMatchObject({ status: "DRAFT", activatedAt: null });
    expect(await financialYearTurnoverMinor(new Date())).toBe(0n);
    const log = await db.auditLogChange.findMany({
      where: { auditLog: { action: "license.payment.reversed" } },
    });
    expect(log.length).toBeGreaterThan(0);
    expect(JSON.stringify(log)).not.toContain(WHY);
    expect(await db.payment.findFirstOrThrow()).toMatchObject({
      status: "REVERSED",
      reversalReason: WHY,
    });

    expect((await pay(1_000, "UTR 77"))?.data?.activated).toBe(true);
    expect(await balances()).toMatchObject({ GATEWAY_CLEARING: 100_000n });
  });

  it("does not throw out students who started: the money is owed instead", async () => {
    const { license, tenant, staff, now, pay } = await contract();
    await proformaFor(license.id);
    actAs(staff);
    await pay(1_000, "UTR-1");
    const student = await createUser();
    await db.licenseSeat.create({
      data: {
        organizationId: tenant.id,
        licenseId: license.id,
        userId: student.id,
        status: "ACTIVATED",
        activatedAt: new Date(),
      },
    });
    const { id: paymentId } = await db.payment.findFirstOrThrow();
    const undone = await reverseLicensePayment({ paymentId, reason: WHY });
    expect(undone?.data?.outcome).toBe("OWED");
    expect((await now()).status).toBe("ACTIVE");
    expect(await remindAboutContractPayments(inDays(12))).toMatchObject({
      contractPaymentsLate: 1,
    });
  });

  it("staff hear of a debt that has no proforma, until they give it up", async () => {
    const { license, tenant, staff, pay } = await contract({ confirmedValueMinor: 100_000n });
    await db.organization.update({ where: { id: tenant.id }, data: { stateCode: "27" } });
    actAs(staff);
    await pay(1_000, "UTR-1");
    await db.licenseSeat.create({
      data: {
        organizationId: tenant.id,
        licenseId: license.id,
        userId: (await createUser()).id,
        status: "ACTIVATED",
        activatedAt: new Date(),
      },
    });
    expect(await remindAboutContractPayments()).toMatchObject({ contractPaymentsUndated: 0 });
    const { id: paymentId } = await db.payment.findFirstOrThrow();
    await reverseLicensePayment({ paymentId, reason: WHY });
    expect(await remindAboutContractPayments()).toMatchObject({ contractPaymentsUndated: 1 });
    expect(
      await db.notification.count({
        where: { userId: staff.id, title: "Contracts are unpaid without a due date" },
      }),
    ).toBe(1);

    const proforma = await proformaFor(license.id);
    expect(await remindAboutContractPayments()).toMatchObject({ contractPaymentsUndated: 0 });
    await cancelLicense({ tenantSlug: tenant.slug, licenseId: license.id });
    await cancelContractProforma({ proformaId: proforma.id });
    expect(await remindAboutContractPayments()).toMatchObject({ contractPaymentsUndated: 0 });
  });

  it("is for staff, and the database wants to know who, when and why", async () => {
    const { license, owner, staff, pay } = await contract();
    await proformaFor(license.id);
    actAs(staff);
    await pay(10, "UTR-1");
    const { id: paymentId } = await db.payment.findFirstOrThrow();
    actAs(owner);
    expect((await reverseLicensePayment({ paymentId, reason: WHY }))?.serverError).toBe(
      "Admin access required.",
    );
    await expect(
      db.payment.update({ where: { id: paymentId }, data: { status: "REVERSED" } }),
    ).rejects.toThrow(/payments_reversal_complete/);
  });

  it("one that could have no invoice is not booked at all", async () => {
    const { license, staff, pay } = await contract();
    await proformaFor(license.id);
    await db.platformSettings.update({ where: { id: 1 }, data: { sellerPhone: null } });
    actAs(staff);
    expect((await pay(1_000, "UTR-1"))?.serverError).toContain("company details");
    expect(await db.payment.count()).toBe(0);
    expect(await db.ledgerTransaction.count()).toBe(0);
  });
});

describe("the pages", () => {
  it("tell staff and the college the same state, and let an admin read but not change", async () => {
    const { license, slug, tenant, proforma } = await started();
    const state = "active, payment due";
    const staffPage = textOf(
      await renderPage(AdminContractPage({ params: Promise.resolve({ licenseId: license.id }) })),
    );
    expect(staffPage).toContain(state);
    expect(staffPage).toContain(proforma.number);

    const admin = await createUser();
    await db.membership.create({
      data: { organizationId: tenant.id, userId: admin.id, role: "ORG_ADMIN" },
    });
    actAs(admin);
    const theirs = textOf(
      await renderPage(
        LicensePage({ params: Promise.resolve({ tenantSlug: slug, licenseId: license.id }) }),
      ),
    );
    expect(theirs).toContain(state);
    expect(theirs).toContain(proforma.number);
    // Why staff let them start is ours.
    expect(theirs).not.toContain(REASON);
    const settings = textOf(
      await renderPage(SettingsPage({ params: Promise.resolve({ tenantSlug: slug }) })),
    );
    expect(settings).toContain("Only an owner can change them");
    expect(settings).not.toContain("Save billing details");
  });
});
