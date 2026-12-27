import type { InvoiceKind } from "@/generated/prisma/enums";
import type { InvoiceDocumentData } from "@/lib/commerce/invoice-access";
import { formatIstDate } from "@/lib/ist";
import { formatMoney } from "@/lib/money";

const TITLE: Record<InvoiceKind, string> = {
  INVOICE: "Invoice",
  TAX_INVOICE: "Tax invoice",
  CREDIT_NOTE: "Credit note",
};

/**
 * The printed document, from the stored row alone. A supplier without a GSTIN was not registered when
 * it was issued, and then the page says nothing about tax at all.
 */
export function InvoiceDocument({ invoice }: { invoice: InvoiceDocumentData }) {
  const money = (minor: bigint) => formatMoney(minor, invoice.currency);
  const taxed = invoice.sellerGstin !== null;
  const taxRows: Array<[string, bigint]> = taxed
    ? [
        ["Taxable value", invoice.taxableMinor],
        ["CGST", invoice.cgstMinor],
        ["SGST", invoice.sgstMinor],
        ["IGST", invoice.igstMinor],
      ]
    : [];

  return (
    <article className="border-border bg-card rounded-2xl border p-6 text-sm sm:p-10 print:rounded-none print:border-0 print:p-0">
      <header className="flex flex-wrap items-start justify-between gap-6">
        <div>
          <div className="text-base font-extrabold">{invoice.sellerLegalName}</div>
          <div className="text-muted-foreground mt-1 whitespace-pre-line">
            {invoice.sellerAddress}
          </div>
          <div className="text-muted-foreground mt-2">
            <div>CIN: {invoice.sellerCin}</div>
            {taxed ? <div>GSTIN: {invoice.sellerGstin}</div> : null}
            <div>{invoice.sellerEmail}</div>
            <div>{invoice.sellerPhone}</div>
            <div>{invoice.sellerWebsite}</div>
          </div>
        </div>
        <div className="sm:text-right">
          <h1 className="font-display text-3xl font-medium tracking-tight">
            {TITLE[invoice.kind]}
          </h1>
          <div className="mt-2 font-bold">{invoice.number}</div>
          <div className="text-muted-foreground">{formatIstDate(invoice.issuedAt)}</div>
          {invoice.voidedAt ? (
            <div className="text-destructive mt-2 font-bold">
              Void since {formatIstDate(invoice.voidedAt)}: the refund it was for did not go through
            </div>
          ) : null}
          {invoice.correctsInvoice ? (
            <div className="text-muted-foreground mt-2">
              For invoice {invoice.correctsInvoice.number} of{" "}
              {formatIstDate(invoice.correctsInvoice.issuedAt)}
            </div>
          ) : null}
        </div>
      </header>

      <section className="mt-8">
        <div className="text-muted-foreground text-xs font-bold">Billed to</div>
        <div className="mt-1 font-bold">{invoice.buyerName}</div>
        {invoice.buyerAddress ? (
          <div className="text-muted-foreground whitespace-pre-line">{invoice.buyerAddress}</div>
        ) : null}
        {invoice.purchaseOrderRef ? (
          <div className="text-muted-foreground">
            Your purchase order: {invoice.purchaseOrderRef}
          </div>
        ) : null}
        {taxed ? (
          <div className="text-muted-foreground">
            {invoice.buyerGstin ? <div>GSTIN: {invoice.buyerGstin}</div> : null}
            <div>Place of supply (state code): {invoice.placeOfSupplyStateCode}</div>
          </div>
        ) : null}
      </section>

      <table className="mt-8 w-full text-left">
        <thead>
          <tr className="border-border text-muted-foreground border-b text-xs">
            <th className="py-2 font-bold">Description</th>
            {taxed ? <th className="py-2 text-right font-bold">SAC</th> : null}
            <th className="py-2 text-right font-bold">Quantity</th>
            {taxed ? <th className="py-2 text-right font-bold">Tax rate</th> : null}
            <th className="py-2 text-right font-bold">Amount</th>
          </tr>
        </thead>
        <tbody>
          {invoice.lines.map((line) => (
            <tr key={line.id} className="border-border border-b">
              <td className="py-3 pr-4">{line.description}</td>
              {taxed ? <td className="py-3 text-right">{invoice.sacCode}</td> : null}
              <td className="py-3 text-right tabular-nums">{line.quantity}</td>
              {taxed ? (
                <td className="py-3 text-right tabular-nums">{line.taxRateBps / 100}%</td>
              ) : null}
              <td className="py-3 text-right tabular-nums">{money(line.totalMinor)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <dl className="mt-4 ml-auto w-full max-w-xs space-y-1">
        {taxRows
          .filter(([, minor]) => minor > 0n)
          .map(([label, minor]) => (
            <div key={label} className="text-muted-foreground flex justify-between">
              <dt>{label}</dt>
              <dd className="tabular-nums">{money(minor)}</dd>
            </div>
          ))}
        <div className="flex justify-between text-base font-extrabold">
          <dt>{invoice.kind === "CREDIT_NOTE" ? "Total credited" : "Total"}</dt>
          <dd className="tabular-nums">{money(invoice.totalMinor)}</dd>
        </div>
      </dl>
    </article>
  );
}
