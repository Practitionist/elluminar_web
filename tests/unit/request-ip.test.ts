import { afterEach, describe, expect, it, vi } from "vitest";

import { clientIp, currentHost } from "@/lib/request-ip";

const headers = (values: Record<string, string>) => new Headers(values);

describe("clientIp", () => {
  it("reads Vercel's own header, first hop, and ignores x-forwarded-for as sent", () => {
    expect(
      clientIp(
        headers({
          "x-vercel-forwarded-for": "203.0.113.7, 10.0.0.1",
          "x-forwarded-for": "1.2.3.4",
        }),
        "vercel",
      ),
    ).toBe("203.0.113.7");
    expect(clientIp(headers({ "x-forwarded-for": "1.2.3.4" }), "vercel")).toBeNull();
  });

  it("never falls back to a header the client can set", () => {
    const spoofed = headers({
      "x-forwarded-for": "1.2.3.4",
      "x-real-ip": "1.2.3.4",
      "x-nf-client-connection-ip": "1.2.3.4",
      "cf-connecting-ip": "1.2.3.4",
      "true-client-ip": "1.2.3.4",
      forwarded: "for=1.2.3.4",
    });
    expect(clientIp(spoofed, "vercel")).toBeNull();
    expect(clientIp(spoofed, "unknown")).toBeNull();
  });

  it("trusts no header on an unknown host", () => {
    expect(
      clientIp(
        headers({ "x-vercel-forwarded-for": "1.2.3.4" }),
        "unknown",
      ),
    ).toBeNull();
  });

  it("drops a value that is not an IP address", () => {
    expect(clientIp(headers({ "x-vercel-forwarded-for": "evil; drop" }), "vercel")).toBeNull();
    expect(clientIp(headers({ "x-vercel-forwarded-for": "" }), "vercel")).toBeNull();
  });
});

describe("currentHost", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ["1", "production", "vercel"],
    ["1", "preview", "vercel"],
    ["1", "development", "unknown"],
    ["", "production", "unknown"],
  ])("VERCEL=%s VERCEL_ENV=%s is %s", (vercel, vercelEnv, host) => {
    vi.stubEnv("VERCEL", vercel);
    vi.stubEnv("VERCEL_ENV", vercelEnv);
    expect(currentHost()).toBe(host);
  });
});
