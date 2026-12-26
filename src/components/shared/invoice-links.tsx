import Link from "next/link";

/** Links to the documents of one sale: its invoice and any credit notes. */
export function InvoiceLinks({
  invoices,
}: {
  invoices: Array<{ id: string; number: string; kind: string; voidedAt: Date | null }>;
}) {
  return invoices.map((invoice) => (
    <Link
      key={invoice.id}
      href={`/invoices/${invoice.id}`}
      className="text-primary text-xs font-semibold hover:underline"
    >
      {invoice.kind === "CREDIT_NOTE" ? "Credit note" : "Invoice"} {invoice.number}
      {invoice.voidedAt ? " (void)" : ""}
    </Link>
  ));
}
