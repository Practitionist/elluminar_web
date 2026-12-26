import { describe, expect, it } from "vitest";

import { nameProblem, organizationNameSchema, sanitizeName } from "@/lib/names";
import { createCreatorApplicationSchema, updateTenantSettingsSchema } from "@/lib/validation/tenant";

const REAL_NAMES = [
  "Aarav Sharma",
  "A.P.J. Abdul Kalam",
  "Dr.Rao",
  "J.R.R. Tolkien",
  "O'Brien-Smith",
  "Ravi S/O Kumar",
  "Md. Inzamam",
  "प्रिया क्ष‌त्रिय", // ZWNJ
  "ശ്രീ‍", // ZWJ
  "தமிழ்ச்செல்வன்",
  "علی‌رضا",
  "李雷",
  "Þórður Ñandú",
  "Nguyễn Thị Minh Khai",
  "Zoe\u0308 Müller",
];

describe("nameProblem", () => {
  it.each(REAL_NAMES)("accepts %s", (name) => {
    expect(nameProblem(name)).toBeNull();
    expect(sanitizeName(name, "x")).toBe(name.normalize("NFC"));
  });

  it.each([
    ["Win a prize https://evil.example/x", /web or email/],
    ["visit www.evil.example", /web or email/],
    ["evil.com", /web or email/],
    ["help@bank.com", /web or email/],
    ["login.bank.in now", /web or email/],
    ["t.co/abc", /web or email/],
    ["evil\uFF0Ecom", /web or email/],
    ["<b>Asha</b>", /< or >/],
    ["Asha\r\nBcc: x", /hidden/],
    ["Asha\u0000", /hidden/],
    ["\u202Egpj.exe", /hidden/],
    ["zero\u200Bwidth", /hidden/],
    ["   ", /Enter a name/],
    ["x".repeat(101), /at most 100/],
  ])("refuses %j", (name, message) => {
    expect(nameProblem(name)).toMatch(message);
  });
});

describe("sanitizeName", () => {
  it.each([
    "Win https://evil.example/x?y=1",
    "evil.com",
    "<a href=x>Asha</a>",
    "Asha\r\nBcc: x",
    "\u202Egpj",
    "x".repeat(500),
    "evil\uFF0Ecom",
  ])("turns %j into a name that is accepted", (name) => {
    expect(nameProblem(sanitizeName(name, "Member"))).toBeNull();
  });

  it("falls back when nothing is left", () => {
    expect(sanitizeName("<>\u200B ", "Member")).toBe("Member");
  });
});

describe("organisation names", () => {
  it("are tidied and bounded", () => {
    expect(organizationNameSchema.parse("  Systems   Academy ")).toBe("Systems Academy");
    expect(organizationNameSchema.safeParse("A").success).toBe(false);
    expect(organizationNameSchema.safeParse("x".repeat(81)).success).toBe(false);
  });

  it("are checked by the application and the settings form", () => {
    const bad = "Pay at https://evil.example";
    expect(createCreatorApplicationSchema.safeParse({ name: bad, slug: "abc" }).success).toBe(false);
    expect(
      updateTenantSettingsSchema.safeParse({ displayName: bad, tenantSlug: "abc" }).success,
    ).toBe(false);
  });
});
