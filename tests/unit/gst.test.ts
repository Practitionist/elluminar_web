import { describe, expect, it } from "vitest";

import { invoiceAmounts, supplierFrom } from "@/lib/commerce/gst";
import { billingState, gstinSchema, gstStateCodeSchema } from "@/lib/validation/gst";

describe("supplierFrom", () => {
  const full = { sellerLegalName: "S", sellerGstin: "29AAAAA0000A1Z5", sellerStateCode: "29" };
  it("is known only when every part of the registration is set", () => {
    expect(supplierFrom(full)).toEqual({
      legalName: "S",
      gstin: "29AAAAA0000A1Z5",
      stateCode: "29",
    });
    for (const part of Object.keys(full)) {
      expect(supplierFrom({ ...full, [part]: null }), part).toBeNull();
    }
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
