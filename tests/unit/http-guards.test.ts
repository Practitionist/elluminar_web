import { describe, expect, it } from "vitest";

import { bearerMatches, constantTimeEqual, readBodyCapped } from "@/lib/http-guards";

describe("constantTimeEqual", () => {
  it("compares equal and unequal strings", () => {
    expect(constantTimeEqual("abc", "abc")).toBe(true);
    expect(constantTimeEqual("abc", "abd")).toBe(false);
    expect(constantTimeEqual("abc", "abcd")).toBe(false);
  });

  it("answers false, not throws, when characters match in count but not in bytes", () => {
    // "é" is two bytes: same string length, different byte length.
    expect(constantTimeEqual("é", "e")).toBe(false);
  });
});

describe("bearerMatches", () => {
  it("accepts exactly `Bearer <secret>`", () => {
    expect(bearerMatches("Bearer s3cret", "s3cret")).toBe(true);
    expect(bearerMatches("Bearer s3cre", "s3cret")).toBe(false);
    expect(bearerMatches("bearer s3cret", "s3cret")).toBe(false);
    expect(bearerMatches("s3cret", "s3cret")).toBe(false);
  });

  it("authorises nobody when no secret is configured", () => {
    expect(bearerMatches("Bearer ", undefined)).toBe(false);
    expect(bearerMatches("Bearer undefined", undefined)).toBe(false);
    expect(bearerMatches(null, "s3cret")).toBe(false);
  });
});

describe("readBodyCapped", () => {
  const post = (body: string, headers: Record<string, string> = {}) =>
    new Request("http://localhost/hook", { method: "POST", body, headers });

  it("returns the body when it fits", async () => {
    expect(await readBodyCapped(post("hello"), 10)).toBe("hello");
  });

  it("refuses an honest content-length over the cap without reading", async () => {
    expect(await readBodyCapped(post("x".repeat(20), { "content-length": "20" }), 10)).toBeNull();
  });

  it("refuses an oversized body whose content-length lies", async () => {
    expect(await readBodyCapped(post("x".repeat(20), { "content-length": "5" }), 10)).toBeNull();
  });

  it("counts bytes, not characters", async () => {
    expect(await readBodyCapped(post("é".repeat(6)), 10)).toBeNull();
    expect(await readBodyCapped(post("é".repeat(5)), 10)).toBe("é".repeat(5));
  });
});
