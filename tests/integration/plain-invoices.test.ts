import { describe, expect, it } from "vitest";

import { confirmCheckout, createCheckout } from "@/actions/checkout";
import { recordLicensePayment } from "@/actions/license";
import { decideRefund, requestRefund } from "@/actions/refunds";
import { findReadableInvoice } from "@/lib/commerce/invoice-access";
import {
  financialYearStart,
  formatInvoiceNumber,
  indianFinancialYear,
} from "@/lib/commerce/invoice-number";
import { chargeLine, issueInvoice } from "@/lib/commerce/invoices";
import { nextInvoiceNumber } from "@/lib/commerce/ledger";
import { handleRazorpaySubscriptionEvent } from "@/lib/commerce/subscriptions";
import { remindAboutGstLimit } from "@/lib/commerce/turnover";
import { db } from "@/lib/db";

import { buy, deliverWebhook, startCheckout } from "./support/checkout";
import { fakeProvider } from "./support/fake-provider";
import {
  createCourse,
  createTenant,
  createUser,
  fulfilmentFootprint,
  setCartToCourses,
  TEST_SETTINGS,
  unregisterSupplier,
} from "./support/fixtures";
import { actAs } from "./support/session";

/** Sales by a company that is not registered for GST: a plain invoice, and no tax anywhere. */

const DAY = 86_400_000;
const number = (series: "INV" | "CN", n: number) =>
  formatInvoiceNumber(series, indianFinancialYear(new Date()), n);

/** No tax account may even exist: a posting with tax would have created it. */
const taxAccounts = () => db.ledgerAccount.count({ where: { kind: "TAX_PAYABLE" } });

const NO_TAX = {
  sellerLegalName: TEST_SETTINGS.sellerLegalName,
  sellerAddress: TEST_SETTINGS.sellerAddress,
  sellerCin: TEST_SETTINGS.sellerCin,
  sellerGstin: null,
  sellerStateCode: null,
  sacCode: null,
  buyerGstin: null,
  placeOfSupplyStateCode: null,
  cgstMinor: 0n,
  sgstMinor: 0n,
  igstMinor: 0n,
};

function licenceFor(organizationId: string) {
  return db.license.create({
    data: {
      organizationId,
      kind: "CATALOG",
      scopeAll: true,
      seats: 1,
      startsAt: new Date(),
      endsAt: new Date(Date.now() + DAY),
    },
  });
}

describe("an unregistered supplier", () => {
  it("sells, invoices and refunds an order without tax", async () => {
    await unregisterSupplier();
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id, { priceMinor: 118_000n });
    const learner = await createUser();
    await setCartToCourses(learner.id, [course.id]);
    actAs(learner);
    // Tax details the buyer gives are accepted and change nothing.
    const { orderId } = (await createCheckout({ billingGstin: "27AAAAA0000A1Z5" }))!.data!;
    const payment = await db.payment.findFirstOrThrow({ where: { orderId } });
    const paid = fakeProvider.pay(payment.providerOrderRef!);
    expect((await confirmCheckout(paid))?.data?.status).toBe("confirmed");
    // The webhook for the same payment issues nothing more.
    await deliverWebhook(fakeProvider.orderPaidEvent(payment.providerOrderRef!), "evt_plain");

    const order = await db.order.findUniqueOrThrow({
      where: { id: orderId },
      include: { items: true },
    });
    const item = order.items[0]!;
    expect(order).toMatchObject({ totalMinor: 118_000n, taxMinor: 0n });
    expect(item).toMatchObject({ taxMinor: 0n, taxRateBps: 0 });
    expect(item.platformFeeMinor! + item.sellerEarningsMinor!).toBe(118_000n);
    // Cash in, platform fee, seller earnings: no tax entry.
    expect(await fulfilmentFootprint(orderId)).toMatchObject({ invoices: 1, ledgerEntries: 3 });

    const invoice = await db.invoice.findFirstOrThrow({ include: { lines: true } });
    expect(invoice).toMatchObject({
      ...NO_TAX,
      kind: "INVOICE",
      number: number("INV", 1),
      buyerName: learner.name,
      paymentId: payment.id,
      taxableMinor: 118_000n,
      totalMinor: 118_000n,
    });
    expect(invoice.lines).toMatchObject([{ taxMinor: 0n, taxRateBps: 0, totalMinor: 118_000n }]);

    await requestRefund({ orderItemId: item.id });
    const refund = await db.refund.findFirstOrThrow();
    actAs(await createUser({ role: "admin" }));
    const decided = await decideRefund({ refundId: refund.id, decision: "APPROVED" });
    expect(decided?.serverError).toBeUndefined();
    const note = await db.invoice.findFirstOrThrow({
      where: { kind: "CREDIT_NOTE" },
      include: { lines: true },
    });
    expect(note).toMatchObject({
      ...NO_TAX,
      number: number("CN", 1),
      correctsInvoiceId: invoice.id,
      totalMinor: 118_000n,
    });
    expect(note.lines).toMatchObject([{ taxMinor: 0n, totalMinor: 118_000n }]);
    expect(await taxAccounts()).toBe(0);
  });

  it("invoices each subscription charge once, however often it is delivered", async () => {
    await unregisterSupplier();
    const user = await createUser();
    const plan = await db.subscriptionPlan.create({ data: { code: "PLAIN", name: "Plain" } });
    await db.subscription.create({
      data: { userId: user.id, planId: plan.id, mode: "TEST", providerSubRef: "sub_plain" },
    });
    const charge = () =>
      handleRazorpaySubscriptionEvent(
        "subscription.charged",
        {
          payload: {
            subscription: { entity: { id: "sub_plain", status: "active" } },
            payment: { entity: { id: "pay_plain", amount: 49_900, method: "card" } },
          },
        },
        "TEST",
      );
    await charge();
    await charge();
    expect(await db.invoice.findMany()).toMatchObject([
      { ...NO_TAX, kind: "INVOICE", number: number("INV", 1), totalMinor: 49_900n },
    ]);
    expect(await taxAccounts()).toBe(0);
  });

  it("invoices a licence payment", async () => {
    await unregisterSupplier();
    const { tenant } = await createTenant({ type: "COLLEGE" });
    const license = await licenceFor(tenant.id);
    actAs(await createUser({ role: "admin" }));
    await recordLicensePayment({ licenseId: license.id, amountRupees: 1000, reference: "UTR-P" });
    expect(await db.invoice.findMany()).toMatchObject([
      { ...NO_TAX, kind: "INVOICE", buyerName: tenant.displayName, totalMinor: 100_000n },
    ]);
    expect(await taxAccounts()).toBe(0);
  });
});

describe("switching GST on or off", () => {
  it("does not invoice an order priced before the switch; the sale still completes", async () => {
    await unregisterSupplier();
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const learner = await createUser();
    const { orderId, providerOrderRef } = await startCheckout(learner, [course.id]);
    await db.platformSettings.update({
      where: { id: 1 },
      data: {
        gstRegistered: true,
        sellerGstin: TEST_SETTINGS.sellerGstin,
        sellerStateCode: TEST_SETTINGS.sellerStateCode,
        sellerSacCode: TEST_SETTINGS.sellerSacCode,
      },
    });
    await confirmCheckout(fakeProvider.pay(providerOrderRef));
    expect((await db.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe("PAID");
    expect(await db.invoice.count()).toBe(0);
  });

  it("does not hand back an unpaid order priced under the other setting", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const learner = await createUser();
    await db.coupon.create({
      data: {
        code: "TENOFF",
        name: "Ten off",
        discountType: "PERCENT",
        percentBps: 1000,
        maxPerUser: 1,
      },
    });
    await setCartToCourses(learner.id, [course.id]);
    actAs(learner);
    const checkout = () => createCheckout({ couponCode: "TENOFF" });
    const first = (await checkout())?.data?.orderId;
    expect(first).toBeTruthy();
    expect((await checkout())?.data?.orderId).toBe(first);
    await unregisterSupplier();
    expect((await checkout())?.serverError).toContain("another unpaid checkout");
  });

  it("is refused by the database until every GST detail is on record", async () => {
    await unregisterSupplier();
    await expect(
      db.platformSettings.update({ where: { id: 1 }, data: { gstRegistered: true } }),
    ).rejects.toThrow(/platform_settings_registered_is_complete/);
  });

  it("an invoice without a GSTIN cannot carry tax or be called a tax invoice", async () => {
    const { tenant } = await createTenant({ type: "COMPANY" });
    const license = await licenceFor(tenant.id);
    const { sellerLegalName, sellerAddress, sellerCin, sellerEmail, sellerPhone, sellerWebsite } =
      TEST_SETTINGS;
    const row = {
      licenseId: license.id,
      sellerLegalName,
      sellerAddress,
      sellerCin,
      sellerEmail,
      sellerPhone,
      sellerWebsite,
      buyerName: "Buyer",
      number: "INV-X",
      totalMinor: 118n,
    };
    for (const bad of [
      { kind: "INVOICE", taxableMinor: 100n, igstMinor: 18n },
      { kind: "TAX_INVOICE", taxableMinor: 118n },
    ] as const) {
      await expect(db.invoice.create({ data: { ...row, ...bad } })).rejects.toThrow(
        /invoices_tax_matches_supplier/,
      );
    }
    await expect(
      db.invoice.create({
        data: { ...row, kind: "INVOICE", taxableMinor: 118n, number: "INV-2627-12345678" },
      }),
    ).rejects.toThrow(/invoices_number_length/);
  });
});

describe("document numbers", () => {
  const next = (at: Date) => db.$transaction((tx) => nextInvoiceNumber(tx, "INV", at));

  it("restart each financial year, and a rolled-back document leaves no gap", async () => {
    const april = financialYearStart(2027);
    const march = new Date(april.getTime() - 1);
    expect(await next(march)).toBe("INV-2627-000001");
    await expect(
      db.$transaction(async (tx) => {
        await nextInvoiceNumber(tx, "INV", march);
        throw new Error("rolled back");
      }),
    ).rejects.toThrow("rolled back");
    expect(await next(march)).toBe("INV-2627-000002");
    expect(await next(april)).toBe("INV-2728-000001");
    // Credit notes count on their own.
    expect(await db.$transaction((tx) => nextInvoiceNumber(tx, "CN", april))).toBe(
      "CN-2728-000001",
    );
  });

  it("are consecutive when issued at the same time, the first of a year included", async () => {
    const at = financialYearStart(2030);
    const numbers = await Promise.all([1, 2, 3, 4].map(() => next(at)));
    expect(numbers.sort()).toEqual([1, 2, 3, 4].map((n) => formatInvoiceNumber("INV", 2030, n)));
  });
});

describe("who can open an invoice", () => {
  const canRead = async (invoiceId: string, user: { id: string }) =>
    (await findReadableInvoice(invoiceId, user.id)) !== null;

  it("an order's: its buyer and nobody else, the seller included", async () => {
    const { tenant, owner: seller } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const buyer = await createUser();
    await buy(buyer, [course.id]);
    const { id } = await db.invoice.findFirstOrThrow();
    expect(await canRead(id, buyer)).toBe(true);
    expect(await canRead(id, seller)).toBe(false);
    expect(await canRead(id, await createUser())).toBe(false);
  });

  it("a licence's: the buying organization's owners and admins, while they are active", async () => {
    const { tenant, owner } = await createTenant({ type: "COLLEGE" });
    const other = await createTenant({ type: "COLLEGE" });
    const join = async (role: "ORG_ADMIN" | "ORG_INSTRUCTOR" | "ORG_STUDENT", status?: "SUSPENDED") => {
      const user = await createUser();
      await db.membership.create({
        data: { organizationId: tenant.id, userId: user.id, role, status },
      });
      return user;
    };
    const license = await licenceFor(tenant.id);
    await db.$transaction((tx) =>
      issueInvoice(tx, {
        target: { licenseId: license.id },
        currency: "INR",
        buyer: { name: "College", address: null, gstin: null, stateCode: "29" },
        lines: [chargeLine("Licence", 118_000n, TEST_SETTINGS.gstRateBps)],
      }),
    );
    const { id } = await db.invoice.findFirstOrThrow();

    expect(await canRead(id, owner)).toBe(true);
    expect(await canRead(id, await join("ORG_ADMIN"))).toBe(true);
    for (const user of [
      await join("ORG_STUDENT"),
      await join("ORG_INSTRUCTOR"),
      await join("ORG_ADMIN", "SUSPENDED"),
      other.owner,
    ]) {
      expect(await canRead(id, user)).toBe(false);
    }
    await db.organization.update({ where: { id: tenant.id }, data: { status: "SUSPENDED" } });
    expect(await canRead(id, owner)).toBe(false);
  });
});

describe("the GST registration limit", () => {
  it("is announced to staff from three quarters of it, once per level per week", async () => {
    await unregisterSupplier();
    await db.platformSettings.update({
      where: { id: 1 },
      data: { gstTurnoverLimitMinor: 100_000n },
    });
    const { tenant } = await createTenant({ type: "COMPANY" });
    const license = await licenceFor(tenant.id);
    const now = new Date();
    const receive = (reference: string, amountMinor: bigint, capturedAt = now) =>
      db.payment.create({
        data: {
          licenseId: license.id,
          provider: "MANUAL",
          providerPaymentRef: reference,
          amountMinor,
          status: "CAPTURED",
          capturedAt,
        },
      });
    const admin = await createUser({ role: "admin" });
    const titles = async () =>
      (await db.notification.findMany({ where: { userId: admin.id } })).map((n) => n.title).sort();

    const lastYear = new Date(financialYearStart(indianFinancialYear(now)).getTime() - 1);
    await receive("UTR-OLD", 90_000n, lastYear);
    await receive("UTR-1", 74_999n);
    await remindAboutGstLimit(now);
    expect(await titles()).toEqual([]);

    await receive("UTR-2", 1n);
    await remindAboutGstLimit(now);
    await remindAboutGstLimit(now);
    expect(await titles()).toEqual(["Yearly sales are nearing the GST registration limit"]);

    await receive("UTR-3", 25_000n);
    await remindAboutGstLimit(now);
    expect(await titles()).toEqual([
      "Yearly sales are nearing the GST registration limit",
      "Yearly sales have reached the GST registration limit",
    ]);
  });
});
