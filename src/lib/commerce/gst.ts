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

/**
 * The rate every price is taxed at: none while the platform is not registered for GST, because an
 * unregistered supplier may not charge or show tax. `getPlatformSettings` applies it, so no caller
 * sees the stored rate.
 */
export function effectiveGstRateBps(settings: {
  gstRegistered: boolean;
  gstRateBps: number;
}): number {
  return settings.gstRegistered ? settings.gstRateBps : 0;
}

type SupplierSettings = {
  gstRegistered: boolean;
  sellerLegalName: string | null;
  sellerAddress: string | null;
  sellerCin: string | null;
  sellerEmail: string | null;
  sellerPhone: string | null;
  sellerWebsite: string | null;
  sellerGstin: string | null;
  sellerStateCode: string | null;
  sellerSacCode: string | null;
};

export type Supplier = {
  sellerLegalName: string;
  sellerAddress: string;
  sellerCin: string;
  sellerEmail: string;
  sellerPhone: string;
  sellerWebsite: string;
  /** Null when the platform is not registered for GST. */
  gst: { sellerGstin: string; sellerStateCode: string; sacCode: string } | null;
};

/** The platform as printed on an invoice, or null until every part it needs is set. */
export function supplierFrom(settings: SupplierSettings): Supplier | null {
  const { sellerLegalName, sellerAddress, sellerCin, sellerEmail, sellerPhone, sellerWebsite } =
    settings;
  if (
    !sellerLegalName ||
    !sellerAddress ||
    !sellerCin ||
    !sellerEmail ||
    !sellerPhone ||
    !sellerWebsite
  ) {
    return null;
  }
  const details = {
    sellerLegalName,
    sellerAddress,
    sellerCin,
    sellerEmail,
    sellerPhone,
    sellerWebsite,
  };
  if (!settings.gstRegistered) return { ...details, gst: null };
  const { sellerGstin, sellerStateCode, sellerSacCode } = settings;
  if (!sellerGstin || !sellerStateCode || !sellerSacCode) return null;
  return { ...details, gst: { sellerGstin, sellerStateCode, sacCode: sellerSacCode } };
}

/**
 * Why an invoice cannot be issued. A document with a guessed fact would be a wrong record.
 * `tax-setting-changed`: the sale was priced before GST was switched on or off, so its lines and the
 * supplier disagree about tax.
 */
export type InvoiceBlock =
  "supplier-unknown" | "place-of-supply-unknown" | "tax-setting-changed";

export function invoiceBlock(
  supplier: Supplier | null,
  placeOfSupplyStateCode: string | null,
  lines: Array<{ taxRateBps: number }>,
): InvoiceBlock | null {
  if (!supplier) return "supplier-unknown";
  if (lines.some((l) => l.taxRateBps > 0 !== (supplier.gst !== null))) return "tax-setting-changed";
  if (supplier.gst && !placeOfSupplyStateCode) return "place-of-supply-unknown";
  return null;
}

export type InvoiceLineInput = {
  orderItemId: string | null;
  description: string;
  quantity: number;
  totalMinor: bigint;
  taxMinor: bigint;
  taxRateBps: number;
};

/** Lines and header totals; amounts are tax-inclusive line totals. `states` is null when no tax is charged. */
export function invoiceAmounts(
  lines: InvoiceLineInput[],
  states: SupplyStates | null,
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
    ...(states ? gstSplit(taxMinor, states) : { cgstMinor: 0n, sgstMinor: 0n, igstMinor: 0n }),
  };
}
