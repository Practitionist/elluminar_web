import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { PrintButton } from "@/components/shared";
import { isPlatformAdmin } from "@/lib/auth/roles";
import { requireUser } from "@/lib/auth/session";
import { findReadableProforma } from "@/lib/commerce/proforma-access";
import { parseUuidParam } from "@/lib/route-params";

import { ProformaDocument } from "./proforma-document";

export const metadata: Metadata = { title: "Proforma invoice", robots: { index: false } };

/** Outside every dashboard group, as the invoice page is, so the print is the document alone. */
export default async function ProformaPage({
  params,
}: {
  params: Promise<{ proformaId: string }>;
}) {
  const { proformaId } = await params;
  const session = await requireUser(`/proformas/${encodeURIComponent(proformaId)}`);
  const proforma = await findReadableProforma(parseUuidParam(proformaId), {
    userId: session.user.id,
    isStaff: isPlatformAdmin(session.user.role),
  });
  if (!proforma) notFound();

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-10 print:max-w-none print:p-0">
      <div className="mb-4 flex justify-end print:hidden">
        <PrintButton label="Download PDF or print" />
      </div>
      <ProformaDocument proforma={proforma} />
    </main>
  );
}
