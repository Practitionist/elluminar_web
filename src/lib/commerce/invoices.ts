import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import {
  invoiceAmounts,
  supplierFrom,
  type InvoiceBlock,
  type InvoiceLineInput,
} from "@/lib/commerce/gst";
import { nextInvoiceNumber } from "@/lib/commerce/ledger";
import { taxFromInclusive } from "@/lib/money";
import { captureMessageThrottled } from "@/lib/observability/throttled-capture";

type Tx = Prisma.TransactionClient;

export type InvoiceTarget =
  { orderId: string } | { subscriptionId: string } | { orgLicenseId: string };

export type InvoiceOutcome =
  | { issued: true; invoiceId: string }
  /** An invoice issued before payment now carries the payment. */
  | { issued: false; attachedTo: string }
  | { issued: false; blocked: InvoiceBlock };

/**
 * Issues the GST tax invoice for an order, a subscription charge or a licence payment, or for the
 * order or contract before it is paid (no `paymentId`). When the supplier's registration or the
 * place of supply is not on record it issues nothing and reports why: the sale stands, and the
 * invoice can be issued once the missing fact is.
 */
export async function issueTaxInvoice(
  tx: Tx,
  input: {
    target: InvoiceTarget;
    paymentId?: string;
    currency: string;
    buyer: { name: string; gstin: string | null; stateCode: string | null };
    lines: InvoiceLineInput[];
  },
): Promise<InvoiceOutcome> {
  const totalMinor = input.lines.reduce((sum, l) => sum + l.totalMinor, 0n);
  if (input.paymentId) {
    const awaiting = await tx.invoice.findFirst({
      where: { kind: "TAX_INVOICE", ...input.target, paymentId: null, totalMinor },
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

  const settings = await tx.platformSettings.findUniqueOrThrow({
    where: { id: 1 },
    select: { sellerLegalName: true, sellerGstin: true, sellerStateCode: true },
  });
  const supplier = supplierFrom(settings);
  const placeOfSupplyStateCode = input.buyer.stateCode;
  if (!supplier || !placeOfSupplyStateCode) {
    const blocked = supplier ? "place-of-supply-unknown" : "supplier-unknown";
    captureMessageThrottled(`invoice:${blocked}`, "a paid sale has no tax invoice", {
      level: "warning",
      tags: { area: "invoice", reason: blocked },
      extra: { ...input.target, paymentId: input.paymentId },
    });
    return { issued: false, blocked };
  }

  const amounts = invoiceAmounts(input.lines, {
    supplierStateCode: supplier.stateCode,
    placeOfSupplyStateCode,
  });
  const invoice = await tx.invoice.create({
    data: {
      kind: "TAX_INVOICE",
      ...input.target,
      paymentId: input.paymentId,
      number: await nextInvoiceNumber(tx, "INV"),
      series: "INV",
      currency: input.currency,
      sellerLegalName: supplier.legalName,
      sellerGstin: supplier.gstin,
      sellerStateCode: supplier.stateCode,
      buyerName: input.buyer.name,
      buyerGstin: input.buyer.gstin,
      placeOfSupplyStateCode,
      ...invoiceTotals(amounts),
      lines: { create: amounts.lines },
    },
    select: { id: true },
  });
  return { issued: true, invoiceId: invoice.id };
}

/**
 * The credit note for one refunded order item. It mirrors the parties and states of the invoice it
 * corrects, whatever the settings say today; a sale that was never invoiced has nothing to correct.
 */
export async function issueCreditNote(
  tx: Tx,
  input: {
    orderId: string;
    paymentId: string;
    refundId: string;
    currency: string;
    line: InvoiceLineInput;
  },
): Promise<boolean> {
  const original = await tx.invoice.findFirst({
    where: { kind: "TAX_INVOICE", orderId: input.orderId },
  });
  if (!original) return false;
  const amounts = invoiceAmounts([input.line], {
    supplierStateCode: original.sellerStateCode,
    placeOfSupplyStateCode: original.placeOfSupplyStateCode,
  });
  await tx.invoice.create({
    data: {
      kind: "CREDIT_NOTE",
      orderId: input.orderId,
      paymentId: input.paymentId,
      refundId: input.refundId,
      number: await nextInvoiceNumber(tx, "CN"),
      series: "CN",
      currency: input.currency,
      sellerLegalName: original.sellerLegalName,
      sellerGstin: original.sellerGstin,
      sellerStateCode: original.sellerStateCode,
      buyerName: original.buyerName,
      buyerGstin: original.buyerGstin,
      placeOfSupplyStateCode: original.placeOfSupplyStateCode,
      ...invoiceTotals(amounts),
      lines: { create: amounts.lines },
    },
  });
  return true;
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
