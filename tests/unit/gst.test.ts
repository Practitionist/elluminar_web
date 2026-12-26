import { describe, expect, it } from "vitest";

import {
  effectiveGstRateBps,
  invoiceAmounts,
  invoiceBlock,
  supplierFrom,
} from "@/lib/commerce/gst";
import { billingState, gstinSchema, gstStateCodeSchema } from "@/lib/validation/gst";

const details = {
  sellerLegalName: "S",
  sellerAddress: "1 Test Street",
  sellerCin: "U00000XX0000XXX000000",
  sellerEmail: "billing@example.test",
  sellerPhone: "+91 00000 00000",
  sellerWebsite: "example.test",
};
const registration = {
  sellerGstin: "29AAAAA0000A1Z5",
  sellerStateCode: "29",
  sellerSacCode: "999293",
};
const registered = { ...details, ...registration, gstRegistered: true };
const unregistered = {
  ...details,
  sellerGstin: null,
  sellerStateCode: null,
  sellerSacCode: null,
  gstRegistered: false,
};

describe("the GST switch", () => {
  it("means no tax while off, whatever rate is stored", () => {
    expect(effectiveGstRateBps({ gstRegistered: false, gstRateBps: 1800 })).toBe(0);
    expect(effectiveGstRateBps({ gstRegistered: true, gstRateBps: 1800 })).toBe(1800);
  });
});

describe("supplierFrom", () => {
  it("needs every company detail, and the registration only when registered", () => {
    expect(supplierFrom(unregistered)).toEqual({ ...details, gst: null });
    expect(supplierFrom(registered)).toEqual({
      ...details,
      gst: { sellerGstin: "29AAAAA0000A1Z5", sellerStateCode: "29", sacCode: "999293" },
    });
    for (const part of Object.keys(details)) {
      expect(supplierFrom({ ...unregistered, [part]: null }), part).toBeNull();
    }
    for (const part of Object.keys(registration)) {
      expect(supplierFrom({ ...registered, [part]: null }), part).toBeNull();
    }
  });

  it("keeps a GSTIN entered early off the invoice until the switch is on", () => {
    expect(supplierFrom({ ...registered, gstRegistered: false })?.gst).toBeNull();
  });
});

describe("invoiceBlock", () => {
  const taxed = [{ taxRateBps: 1800 }];
  const untaxed = [{ taxRateBps: 0 }];
  it("lets a plain invoice go without the buyer's state, and a tax invoice not", () => {
    expect(invoiceBlock(supplierFrom(unregistered), null, untaxed)).toBeNull();
    expect(invoiceBlock(supplierFrom(registered), null, taxed)).toBe("place-of-supply-unknown");
    expect(invoiceBlock(supplierFrom(registered), "27", taxed)).toBeNull();
    expect(invoiceBlock(null, "27", taxed)).toBe("supplier-unknown");
  });

  it("refuses a sale priced under the other setting", () => {
    expect(invoiceBlock(supplierFrom(unregistered), "27", taxed)).toBe("tax-setting-changed");
    expect(invoiceBlock(supplierFrom(registered), "27", untaxed)).toBe("tax-setting-changed");
  });
});

describe("invoiceAmounts", () => {
  it("adds up: taxable plus tax is the total", () => {
    const line = {
      orderItemId: null,
      description: "x",
      quantity: 1,
      totalMinor: 1_180n,
      taxMinor: 180n,
      taxRateBps: 1800,
    };
    const a = invoiceAmounts([line, line], {
      supplierStateCode: "29",
      placeOfSupplyStateCode: "27",
    });
    expect(a).toMatchObject({
      taxableMinor: 2_000n,
      igstMinor: 360n,
      cgstMinor: 0n,
      totalMinor: 2_360n,
    });
  });
});

describe("invoiceAmounts without tax", () => {
  it("is the total alone", () => {
    const line = {
      orderItemId: null,
      description: "x",
      quantity: 1,
      totalMinor: 1_180n,
      taxMinor: 0n,
      taxRateBps: 0,
    };
    expect(invoiceAmounts([line], null)).toMatchObject({
      taxableMinor: 1_180n,
      totalMinor: 1_180n,
      cgstMinor: 0n,
      sgstMinor: 0n,
      igstMinor: 0n,
    });
  });
});

describe("buyer tax details", () => {
  it("takes the state from a GSTIN over a chosen one, and is unknown without either", () => {
    expect(billingState({ gstin: "27AAAAA0000A1Z5", stateCode: "29" })).toBe("27");
    expect(billingState({ stateCode: "29" })).toBe("29");
    expect(billingState({})).toBeNull();
  });

  it("accepts real state codes and well-formed GSTINs only", () => {
    for (const ok of ["01", "29", "38", "97"])
      expect(gstStateCodeSchema.safeParse(ok).success, ok).toBe(true);
    for (const bad of ["00", "39", "9", "KA"])
      expect(gstStateCodeSchema.safeParse(bad).success, bad).toBe(false);
    expect(gstinSchema.parse(" 29aaaaa0000a1z5 ")).toBe("29AAAAA0000A1Z5");
    expect(gstinSchema.safeParse("29AAAAA0000A1X5").success).toBe(false);
  });
});
