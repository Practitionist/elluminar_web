import { describe, expect, it } from "vitest";

import { safeNextPath } from "@/lib/auth/safe-redirect";

describe("safeNextPath", () => {
  it.each(["/learn", "/accept-invitation/abc", "/cart?x=1#y", "/c/acme/courses"])(
    "keeps same-origin path %s",
    (path) => {
      expect(safeNextPath(path)).toBe(path);
    },
  );

  it.each([
    null,
    undefined,
    "",
    "learn",
    "https://evil.example",
    "//evil.example",
    "//evil.example/learn",
    "/\\evil.example",
    "/\\/evil.example",
    "/\t/evil.example",
    "/\n/evil.example",
    "/learn\\..\\evil",
    "javascript:alert(1)",
    " /learn",
  ])("falls back for %j", (value) => {
    expect(safeNextPath(value)).toBe("/learn");
  });

  it("uses the supplied fallback", () => {
    expect(safeNextPath("//evil.example", "/")).toBe("/");
  });
});
