/** The two states that decide the tax split. Both are facts on record; neither is ever assumed. */
export type SupplyStates = { supplierStateCode: string; placeOfSupplyStateCode: string };

/** CGST + SGST for a supply within one state, IGST between two. Odd paise go to SGST. */
export function gstSplit(
  taxMinor: bigint,
  states: SupplyStates,
): { cgstMinor: bigint; sgstMinor: bigint; igstMinor: bigint } {
  if (states.supplierStateCode !== states.placeOfSupplyStateCode) {
    return { cgstMinor: 0n, sgstMinor: 0n, igstMinor: taxMinor };
  }
  const cgstMinor = taxMinor / 2n;
  return { cgstMinor, sgstMinor: taxMinor - cgstMinor, igstMinor: 0n };
}

export type Supplier = { legalName: string; gstin: string; stateCode: string };

/** The platform's GST registration from `PlatformSettings`, or null until every part of it is set. */
export function supplierFrom(settings: {
  sellerLegalName: string | null;
  sellerGstin: string | null;
  sellerStateCode: string | null;
}): Supplier | null {
  const { sellerLegalName, sellerGstin, sellerStateCode } = settings;
  if (!sellerLegalName || !sellerGstin || !sellerStateCode) return null;
  return { legalName: sellerLegalName, gstin: sellerGstin, stateCode: sellerStateCode };
}

/** Why a tax invoice cannot be issued. A document with a guessed state would be a wrong tax record. */
export type InvoiceBlock = "supplier-unknown" | "place-of-supply-unknown";

export type InvoiceLineInput = {
  orderItemId: string | null;
  description: string;
  quantity: number;
  totalMinor: bigint;
  taxMinor: bigint;
  taxRateBps: number;
};

/** Lines and header totals of a GST document; amounts are tax-inclusive line totals. */
export function invoiceAmounts(
  lines: InvoiceLineInput[],
  states: SupplyStates,
) {
  const rows = lines.map((l, i) => ({
    position: i + 1,
    orderItemId: l.orderItemId,
    description: l.description,
    quantity: l.quantity,
    taxableMinor: l.totalMinor - l.taxMinor,
    taxRateBps: l.taxRateBps,
    taxMinor: l.taxMinor,
    totalMinor: l.totalMinor,
  }));
  const taxMinor = rows.reduce((s, r) => s + r.taxMinor, 0n);
  return {
    lines: rows,
    taxableMinor: rows.reduce((s, r) => s + r.taxableMinor, 0n),
    totalMinor: rows.reduce((s, r) => s + r.totalMinor, 0n),
    ...gstSplit(taxMinor, states),
  };
}
