import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { PrintButton } from "@/components/shared";
import { requireUser } from "@/lib/auth/session";
import { findReadableInvoice } from "@/lib/commerce/invoice-access";
import { parseUuidParam } from "@/lib/route-params";

import { InvoiceDocument } from "./invoice-document";

export const metadata: Metadata = { title: "Invoice", robots: { index: false } };

/** Outside every dashboard group, so the print is the document and not the menu around it. */
export default async function InvoicePage({ params }: { params: Promise<{ invoiceId: string }> }) {
  const { invoiceId } = await params;
  const session = await requireUser(`/invoices/${encodeURIComponent(invoiceId)}`);
  const invoice = await findReadableInvoice(parseUuidParam(invoiceId), session.user.id);
  if (!invoice) notFound();

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-10 print:max-w-none print:p-0">
      <div className="mb-4 flex justify-end print:hidden">
        <PrintButton label="Download PDF or print" />
      </div>
      <InvoiceDocument invoice={invoice} />
    </main>
  );
}
