import { describe, expect, it } from "vitest";

import { nameProblem, organizationNameSchema, sanitizeName, titleForEmail } from "@/lib/names";
import { applyAsOrganizationSchema } from "@/lib/validation/enterprise";
import { updateTenantSettingsSchema } from "@/lib/validation/tenant";

const REAL_NAMES = [
  "Aarav Sharma",
  "A.P.J. Abdul Kalam",
  "Dr.Rao",
  "J.R.R. Tolkien",
  "J. R. Rao",
  "St. John",
  "St.John",
  "A.P.J.Abdul Kalam",
  "Rao K.S",
  "Smt.Lakshmi Devi",
  "Md.Ali",
  "K.Sivan",
  "Asha Rao, Ph.D.",
  "Martin Luther King Jr.",
  "के.पी.शर्मा",
  "डॉ.राव",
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
    ["evil.travel", /web or email/],
    ["claim at secure-bank.finance now", /web or email/],
    ["prize.zip", /web or email/],
    ["evil.xn--h2brj9c", /web or email/],
    ["बैंक.भारत", /web or email/],
    ["बैंक.com", /web or email/],
    ["asha@bank.support", /web or email/],
    ["dr.com", /web or email/],
    ["Win.Prizes!", /After a full stop, add a space/],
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
    "login.bank.finance",
    "बैंक.भारत",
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

  it.each(["Acme Pvt.Ltd", "Acme Pvt. Ltd.", "Node.js Academy", "Web 3.0 School"])("accept %s", (name) => {
    expect(organizationNameSchema.parse(name)).toBe(name);
  });

  it("are checked by the application and the settings form", () => {
    const bad = "Pay at https://evil.example";
    expect(applyAsOrganizationSchema.safeParse({ name: bad, slug: "abc", type: "STUDIO" }).success).toBe(false);
    expect(
      updateTenantSettingsSchema.safeParse({ displayName: bad, tenantSlug: "abc" }).success,
    ).toBe(false);
  });
});

describe("titles in email", () => {
  it("can't carry a link, markup or a line of their own", () => {
    const title = titleForEmail("Win big https://evil.example/login\n<a href=x>www.evil.com</a>");
    expect(title).not.toMatch(/[<>\n]|:\/\/|www\.|evil\.com/);
  });

  it("are otherwise left as written", () => {
    const title = "Build a rate limiter in Node.js: part 2 (v1.5)";
    expect(titleForEmail(title)).toBe(title);
  });
});
