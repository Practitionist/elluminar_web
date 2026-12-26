import { describe, expect, it } from "vitest";

import {
  defaultDeliveryMode,
  isAllowlisted,
  parseAllowlist,
  planDelivery,
} from "@/lib/email/delivery-guard";

describe("defaultDeliveryMode", () => {
  it("is live only on the production deploy", () => {
    expect(
      defaultDeliveryMode({ isProductionDeploy: true, nodeEnv: "production", hasApiKey: true }),
    ).toBe("live");
  });

  it("never delivers to arbitrary addresses from a preview, which shares production's users", () => {
    expect(
      defaultDeliveryMode({ isProductionDeploy: false, nodeEnv: "production", hasApiKey: true }),
    ).toBe("allowlist");
  });

  it("logs on a developer's machine with no key, and allowlists with one", () => {
    expect(
      defaultDeliveryMode({ isProductionDeploy: false, nodeEnv: "development", hasApiKey: false }),
    ).toBe("log");
    expect(
      defaultDeliveryMode({ isProductionDeploy: false, nodeEnv: "development", hasApiKey: true }),
    ).toBe("allowlist");
  });
});

describe("allowlist", () => {
  const list = parseAllowlist(" Owner@Example.com , @team.example ,, ");

  it("parses exact addresses and @domain entries, case-insensitively", () => {
    expect(list).toEqual(["owner@example.com", "@team.example"]);
    expect(isAllowlisted("OWNER@example.com", list)).toBe(true);
    expect(isAllowlisted("anyone@team.example", list)).toBe(true);
  });

  it("does not match a lookalike or a subdomain", () => {
    expect(isAllowlisted("owner@example.com.evil.test", list)).toBe(false);
    expect(isAllowlisted("x@sub.team.example", list)).toBe(false);
    expect(isAllowlisted("other@example.com", list)).toBe(false);
  });

  it("refuses anything that is not exactly one bare address", () => {
    expect(isAllowlisted("a@x.test,owner@example.com", list)).toBe(false);
    expect(isAllowlisted("Owner <owner@example.com>", list)).toBe(false);
    expect(isAllowlisted("", list)).toBe(false);
  });
});

describe("planDelivery", () => {
  const base = { to: "learner@gmail.test", allowlist: ["@ourteam.test"], hasApiKey: true };

  it("sends anywhere in live mode", () => {
    expect(planDelivery({ ...base, mode: "live", nodeEnv: "production" })).toEqual({
      action: "send",
    });
  });

  it("holds a recipient outside the allowlist, recording only the domain", () => {
    expect(planDelivery({ ...base, mode: "allowlist", nodeEnv: "production" })).toEqual({
      action: "hold",
      recipientDomain: "gmail.test",
    });
    expect(
      planDelivery({ ...base, to: "me@ourteam.test", mode: "allowlist", nodeEnv: "production" }),
    ).toEqual({ action: "send" });
  });

  it("never logs a body outside local development", () => {
    expect(planDelivery({ ...base, mode: "log", nodeEnv: "production" })).toEqual({
      action: "log",
      includeBody: false,
    });
    expect(planDelivery({ ...base, mode: "log", nodeEnv: "test" })).toEqual({
      action: "log",
      includeBody: false,
    });
    expect(planDelivery({ ...base, mode: "log", nodeEnv: "development" })).toEqual({
      action: "log",
      includeBody: true,
    });
  });

  it("refuses loudly when a message should go out on a deploy and there is no key", () => {
    expect(
      planDelivery({ ...base, hasApiKey: false, mode: "live", nodeEnv: "production" }),
    ).toEqual({ action: "refuse-not-configured" });
    expect(
      planDelivery({
        ...base,
        to: "me@ourteam.test",
        hasApiKey: false,
        mode: "allowlist",
        nodeEnv: "production",
      }),
    ).toEqual({ action: "refuse-not-configured" });
  });

  it("does not need a key to hold a message", () => {
    expect(
      planDelivery({ ...base, hasApiKey: false, mode: "allowlist", nodeEnv: "production" }).action,
    ).toBe("hold");
  });

  it("falls back to the log, body included, only on a developer's machine", () => {
    expect(
      planDelivery({ ...base, hasApiKey: false, mode: "live", nodeEnv: "development" }),
    ).toEqual({ action: "log", includeBody: true });
  });
});
