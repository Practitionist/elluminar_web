import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

const { isUuid, parseUuidParam } = await import("@/lib/route-params");
const { platformRoles } = await import("@/lib/auth/admin-access");

describe("parseUuidParam", () => {
  it("returns a UUID unchanged", () => {
    const id = "0190a5b1-7c2e-7a3b-9c4d-5e6f7a8b9c0d";
    expect(parseUuidParam(id)).toBe(id);
    expect(isUuid(id)).toBe(true);
  });

  it.each(["", "abc", "clx0abc123", "0190a5b1-7c2e-7a3b-9c4d-5e6f7a8b9c0", "../etc"])(
    "404s on %j",
    (value) => {
      expect(() => parseUuidParam(value)).toThrow("NEXT_NOT_FOUND");
      expect(isUuid(value)).toBe(false);
    },
  );
});

describe("platformRoles (Better Auth admin plugin)", () => {
  const listUsers = { user: ["list"] } as const;
  const ban = { user: ["ban"] } as const;

  it("is keyed by the PlatformRole enum values", () => {
    expect(Object.keys(platformRoles).sort()).toEqual(["ADMIN", "SUPPORT", "USER"]);
  });

  it("authorises ADMIN on admin endpoints", () => {
    expect(platformRoles.ADMIN.authorize(listUsers).success).toBe(true);
    expect(platformRoles.ADMIN.authorize(ban).success).toBe(true);
  });

  it("does not authorise USER or SUPPORT", () => {
    for (const role of [platformRoles.USER, platformRoles.SUPPORT]) {
      expect(role.authorize(listUsers).success).toBe(false);
      expect(role.authorize(ban).success).toBe(false);
    }
  });
});
