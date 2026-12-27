import { describe, expect, it } from "vitest";

import { assertConsentScope, isConsentGranted } from "@/lib/consent/current";

const at = (minute: number) => new Date(Date.UTC(2027, 0, 1, 0, minute));

describe("isConsentGranted", () => {
  it("follows the latest answer, whatever order the rows come in", () => {
    const yes = { decision: "GRANTED" as const, recordedAt: at(1) };
    const no = { decision: "WITHDRAWN" as const, recordedAt: at(2) };
    const again = { decision: "GRANTED" as const, recordedAt: at(3) };
    expect(isConsentGranted([yes])).toBe(true);
    expect(isConsentGranted([no, yes])).toBe(false);
    expect(isConsentGranted([again, yes, no])).toBe(true);
  });

  it("no answer is a no, and so is a tie", () => {
    expect(isConsentGranted([])).toBe(false);
    expect(
      isConsentGranted([
        { decision: "GRANTED", recordedAt: at(1) },
        { decision: "DECLINED", recordedAt: at(1) },
      ]),
    ).toBe(false);
  });
});

describe("assertConsentScope", () => {
  it("recording needs a session and nothing else may name one", () => {
    expect(() => assertConsentScope("SESSION_RECORDING", null)).toThrow();
    expect(() => assertConsentScope("MARKETING_EMAIL", "s")).toThrow();
    expect(() => assertConsentScope("SESSION_RECORDING", "s")).not.toThrow();
    expect(() => assertConsentScope("PRIVACY_NOTICE", null)).not.toThrow();
  });

  it("what an organization can see names the organization, and nothing else may", () => {
    expect(() => assertConsentScope("ORGANIZATION_ACCESS", null)).toThrow();
    expect(() => assertConsentScope("ORGANIZATION_ACCESS", null, "o")).not.toThrow();
    expect(() => assertConsentScope("PRIVACY_NOTICE", null, "o")).toThrow();
  });
});
