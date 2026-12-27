import type { ProformaDocumentData } from "@/lib/commerce/proforma-access";
import { formatIstDate } from "@/lib/ist";
import { formatMoney } from "@/lib/money";

/**
 * The printed proforma: the stored row, which never changes, and above it what is left to pay today. Nothing on it
 * may be read as an invoice or a receipt. It says where to pay only while
 * something is owed and the account is still ours.
 */
export function ProformaDocument({ proforma: p }: { proforma: ProformaDocumentData }) {
  const money = (minor: bigint) => formatMoney(minor, p.currency);
  const bank: Array<[string, string]> = [
    ["Account name", p.bankAccountName],
    ["Bank", p.bankName],
    ["Account number", p.bankAccountNumber],
    ["IFSC", p.bankIfsc],
    ["Payment reference", p.number],
  ];
  const paid = p.owedMinor === 0n;
  const standing = p.cancelledAt
    ? null
    : paid
      ? "Paid in full. Please do not pay it again."
      : p.owedMinor !== p.totalMinor
        ? `Left to pay today: ${money(p.owedMinor)}.`
        : null;
  return (
    <article className="border-border bg-card rounded-2xl border p-6 text-sm sm:p-10 print:rounded-none print:border-0 print:p-0">
      {p.cancelledAt ? (
        <div className="text-destructive mb-6 text-base font-bold">
          {p.replacedBy
            ? `No longer valid: replaced by ${p.replacedBy.number} on ${formatIstDate(p.cancelledAt)}. Do not pay this one.`
            : `Withdrawn on ${formatIstDate(p.cancelledAt)}. Do not pay it.`}
        </div>
      ) : null}
      {standing ? <div className="mb-6 text-base font-bold">{standing}</div> : null}
      <header className="flex flex-wrap items-start justify-between gap-6">
        <div>
          <div className="text-base font-extrabold">{p.sellerLegalName}</div>
          <div className="text-muted-foreground mt-1 whitespace-pre-line">{p.sellerAddress}</div>
          <div className="text-muted-foreground mt-2">
            <div>CIN: {p.sellerCin}</div>
            {p.sellerGstin ? <div>GSTIN: {p.sellerGstin}</div> : null}
            <div>{p.sellerEmail}</div>
            <div>{p.sellerPhone}</div>
            <div>{p.sellerWebsite}</div>
          </div>
        </div>
        <div className="sm:text-right">
          <h1 className="font-display text-3xl font-medium tracking-tight">Proforma invoice</h1>
          <div className="mt-1 font-bold">Not a tax invoice. This is not a receipt.</div>
          <div className="mt-2 font-bold">{p.number}</div>
          <div className="text-muted-foreground">Issued {formatIstDate(p.issuedAt)}</div>
          {p.replaces ? (
            <div className="text-muted-foreground">Replaces {p.replaces.number}</div>
          ) : null}
        </div>
      </header>

      <section className="mt-8 flex flex-wrap justify-between gap-6">
        <div>
          <div className="text-muted-foreground text-xs font-bold">For</div>
          <div className="mt-1 font-bold">{p.buyerName}</div>
          <div className="text-muted-foreground whitespace-pre-line">{p.buyerAddress}</div>
          {p.buyerGstin ? <div className="text-muted-foreground">GSTIN: {p.buyerGstin}</div> : null}
        </div>
        {p.purchaseOrderRef ? (
          <div>
            <div className="text-muted-foreground text-xs font-bold">Your purchase order</div>
            <div className="mt-1 font-bold">{p.purchaseOrderRef}</div>
          </div>
        ) : null}
        <div className="sm:text-right">
          <div className="text-muted-foreground text-xs font-bold">Please pay by</div>
          <div className="mt-1 text-base font-bold">{formatIstDate(p.dueAt)}</div>
        </div>
      </section>

      <table className="mt-8 w-full text-left">
        <thead>
          <tr className="border-border text-muted-foreground border-b text-xs">
            <th className="py-2 font-bold">Description</th>
            <th className="py-2 text-right font-bold">Amount</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-border border-b">
            <td className="py-3 pr-4">{p.description}</td>
            <td className="py-3 text-right tabular-nums">{money(p.totalMinor)}</td>
          </tr>
        </tbody>
      </table>
      <dl className="mt-4 ml-auto w-full max-w-xs space-y-1">
        <div className="flex justify-between text-base font-extrabold">
          <dt>{standing ? "Amount asked for" : "Amount to pay"}</dt>
          <dd className="tabular-nums">{money(p.totalMinor)}</dd>
        </div>
        {p.taxMinor > 0n ? (
          <div className="text-muted-foreground flex justify-between">
            <dt>Of which GST at {p.taxRateBps / 100}%</dt>
            <dd className="tabular-nums">{money(p.taxMinor)}</dd>
          </div>
        ) : null}
      </dl>

      {paid ? null : !p.bankIsCurrent ? (
        <p className="text-destructive mt-8 font-bold">
          Our bank account has changed since this was issued, so it is not shown here. Please ask us
          for a new version before you pay: {p.sellerEmail}, {p.sellerPhone}.
        </p>
      ) : (
        <section className="mt-8">
          <div className="text-muted-foreground text-xs font-bold">Pay by bank transfer to</div>
          <dl className="mt-2 grid max-w-md grid-cols-2 gap-1">
            {bank.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="font-bold">{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      <p className="text-muted-foreground mt-8 text-xs">
        This is a request for payment, not an invoice or a receipt. An invoice is issued when the
        payment arrives. If you deduct income tax at source, tell us the amount, so that it counts
        towards what you owe.
      </p>
    </article>
  );
}
