/**
 * CGST + SGST for an intra-state supply, IGST otherwise. An unknown place of supply or supplier
 * state is treated as intra-state (the supplier's location). Odd paise go to SGST.
 */
export function gstSplit(
  taxMinor: bigint,
  states: { supplierStateCode: string | null; placeOfSupplyStateCode: string | null },
): { cgstMinor: bigint; sgstMinor: bigint; igstMinor: bigint } {
  const interState =
    states.supplierStateCode != null &&
    states.placeOfSupplyStateCode != null &&
    states.supplierStateCode !== states.placeOfSupplyStateCode;
  if (interState) return { cgstMinor: 0n, sgstMinor: 0n, igstMinor: taxMinor };
  const cgstMinor = taxMinor / 2n;
  return { cgstMinor, sgstMinor: taxMinor - cgstMinor, igstMinor: 0n };
}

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
  states: { supplierStateCode: string | null; placeOfSupplyStateCode: string | null },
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
