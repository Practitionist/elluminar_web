import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { InvoiceKind } from "@/generated/prisma/enums";
import {
  invoiceAmounts,
  supplierFrom,
  invoiceBlock,
  type InvoiceBlock,
  type InvoiceLineInput,
} from "@/lib/commerce/gst";
import { nextInvoiceNumber } from "@/lib/commerce/ledger";
import { taxFromInclusive } from "@/lib/money";
import { captureMessageThrottled } from "@/lib/observability/throttled-capture";

type Tx = Prisma.TransactionClient;

/** Matches invoices of either kind, and no credit note. */
export const IS_INVOICE = {
  kind: { in: [InvoiceKind.INVOICE, InvoiceKind.TAX_INVOICE] },
} satisfies Prisma.InvoiceWhereInput;

export type InvoiceTarget =
  { orderId: string } | { subscriptionId: string } | { orgLicenseId: string };

export type InvoiceOutcome =
  | { issued: true; invoiceId: string }
  /** An invoice issued before payment now carries the payment. */
  | { issued: false; attachedTo: string }
  | { issued: false; blocked: InvoiceBlock };

/**
 * Issues the invoice for an order, a subscription charge or a licence payment, or for the order or
 * contract before it is paid (no `paymentId`): a plain invoice while the platform is not registered
 * for GST, a tax invoice once it is. When a fact the document needs is not on record it issues
 * nothing and reports why; the sale stands.
 */
export async function issueInvoice(
  tx: Tx,
  input: {
    target: InvoiceTarget;
    paymentId?: string;
    currency: string;
    buyer: {
      name: string;
      address: string | null;
      gstin: string | null;
      stateCode: string | null;
    };
    /** The buyer's own purchase-order number. */
    purchaseOrderRef?: string | null;
    lines: InvoiceLineInput[];
  },
): Promise<InvoiceOutcome> {
  const totalMinor = input.lines.reduce((sum, l) => sum + l.totalMinor, 0n);
  if (input.paymentId) {
    const awaiting = await tx.invoice.findFirst({
      where: { ...IS_INVOICE, ...input.target, paymentId: null, totalMinor },
      orderBy: { issuedAt: "asc" },
      select: { id: true },
    });
    if (awaiting) {
      const attached = await tx.invoice.updateMany({
        where: { id: awaiting.id, paymentId: null },
        data: { paymentId: input.paymentId },
      });
      if (attached.count === 1) return { issued: false, attachedTo: awaiting.id };
    }
  }

  const settings = await tx.platformSettings.findUniqueOrThrow({ where: { id: 1 } });
  const supplier = supplierFrom(settings);
  const blocked = invoiceBlock(supplier, input.buyer.stateCode, input.lines);
  if (!supplier || blocked) {
    const reason = blocked ?? "supplier-unknown";
    captureMessageThrottled(`invoice:${reason}`, "a sale has no invoice", {
      level: "warning",
      tags: { area: "invoice", reason },
      extra: { ...input.target, paymentId: input.paymentId },
    });
    return { issued: false, blocked: reason };
  }

  const { gst, ...seller } = supplier;
  const placeOfSupplyStateCode = gst ? input.buyer.stateCode : null;
  const amounts = invoiceAmounts(
    input.lines,
    gst && placeOfSupplyStateCode
      ? { supplierStateCode: gst.sellerStateCode, placeOfSupplyStateCode }
      : null,
  );
  const issuedAt = new Date();
  const invoice = await tx.invoice.create({
    data: {
      kind: gst ? "TAX_INVOICE" : "INVOICE",
      ...input.target,
      paymentId: input.paymentId,
      number: await nextInvoiceNumber(tx, "INV", issuedAt),
      series: "INV",
      issuedAt,
      currency: input.currency,
      ...seller,
      ...gst,
      buyerName: input.buyer.name,
      buyerAddress: input.buyer.address,
      // A tax number belongs on a tax document only.
      buyerGstin: gst ? input.buyer.gstin : null,
      purchaseOrderRef: input.purchaseOrderRef,
      placeOfSupplyStateCode,
      ...invoiceTotals(amounts),
      lines: { create: amounts.lines },
    },
    select: { id: true },
  });
  return { issued: true, invoiceId: invoice.id };
}

/**
 * The credit note for order items or a charge whose money went back, by a refund or a lost dispute. It mirrors the parties, states and tax of the invoice
 * it corrects, whatever the settings say today; a sale that was never invoiced has nothing to correct.
 */
export async function issueCreditNote(
  tx: Tx,
  input: {
    /** Finds the invoice it corrects. */
    original: { orderId: string } | { paymentId: string };
    paymentId: string;
    /** `isReversal`: staff took back a payment they had recorded by mistake. */
    cause: { refundId: string } | { disputeId: string } | { isReversal: true };
    currency: string;
    /** Left out, it credits every line of the invoice. */
    lines?: InvoiceLineInput[];
  },
): Promise<boolean> {
  const original = await tx.invoice.findFirst({
    where: { ...IS_INVOICE, ...input.original },
    include: { lines: { orderBy: { position: "asc" } } },
  });
  if (!original) return false;
  const { sellerStateCode, placeOfSupplyStateCode } = original;
  const amounts = invoiceAmounts(
    input.lines ?? original.lines,
    sellerStateCode && placeOfSupplyStateCode
      ? { supplierStateCode: sellerStateCode, placeOfSupplyStateCode }
      : null,
  );
  const issuedAt = new Date();
  await tx.invoice.create({
    data: {
      kind: "CREDIT_NOTE",
      orderId: original.orderId,
      subscriptionId: original.subscriptionId,
      orgLicenseId: original.orgLicenseId,
      paymentId: input.paymentId,
      ...input.cause,
      correctsInvoiceId: original.id,
      number: await nextInvoiceNumber(tx, "CN", issuedAt),
      series: "CN",
      issuedAt,
      currency: input.currency,
      sellerLegalName: original.sellerLegalName,
      sellerAddress: original.sellerAddress,
      sellerCin: original.sellerCin,
      sellerEmail: original.sellerEmail,
      sellerPhone: original.sellerPhone,
      sellerWebsite: original.sellerWebsite,
      sellerGstin: original.sellerGstin,
      sellerStateCode,
      sacCode: original.sacCode,
      buyerName: original.buyerName,
      buyerAddress: original.buyerAddress,
      buyerGstin: original.buyerGstin,
      purchaseOrderRef: original.purchaseOrderRef,
      placeOfSupplyStateCode,
      ...invoiceTotals(amounts),
      lines: { create: amounts.lines },
    },
  });
  return true;
}

/**
 * The refund behind a credit note failed after it was issued. The note keeps its number and its row, so
 * the series has no gap, and is marked void; a later refund of the same item gets a note of its own.
 */
export async function voidCreditNote(tx: Tx, refundId: string) {
  await tx.invoice.updateMany({
    where: { kind: "CREDIT_NOTE", refundId, voidedAt: null },
    data: { voidedAt: new Date() },
  });
}

/** One line for a charge that is not made of order items: a subscription period or a contract payment. */
export function chargeLine(
  description: string,
  amountMinor: bigint,
  gstRateBps: number,
): InvoiceLineInput {
  return {
    orderItemId: null,
    description,
    quantity: 1,
    totalMinor: amountMinor,
    taxMinor: taxFromInclusive(amountMinor, gstRateBps).taxMinor,
    taxRateBps: gstRateBps,
  };
}

function invoiceTotals(amounts: ReturnType<typeof invoiceAmounts>) {
  const { taxableMinor, cgstMinor, sgstMinor, igstMinor, totalMinor } = amounts;
  return { taxableMinor, cgstMinor, sgstMinor, igstMinor, totalMinor };
}
