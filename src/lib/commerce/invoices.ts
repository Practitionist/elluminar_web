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
      placeOfSupplyStateCode,
      ...invoiceTotals(amounts),
      lines: { create: amounts.lines },
    },
    select: { id: true },
  });
  return { issued: true, invoiceId: invoice.id };
}

/**
 * The credit note for one refunded order item. It mirrors the parties, states and tax of the invoice
 * it corrects, whatever the settings say today; a sale that was never invoiced has nothing to correct.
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
    where: { ...IS_INVOICE, orderId: input.orderId },
  });
  if (!original) return false;
  const { sellerStateCode, placeOfSupplyStateCode } = original;
  const amounts = invoiceAmounts(
    [input.line],
    sellerStateCode && placeOfSupplyStateCode
      ? { supplierStateCode: sellerStateCode, placeOfSupplyStateCode }
      : null,
  );
  const issuedAt = new Date();
  await tx.invoice.create({
    data: {
      kind: "CREDIT_NOTE",
      orderId: input.orderId,
      paymentId: input.paymentId,
      refundId: input.refundId,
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
      placeOfSupplyStateCode,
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
