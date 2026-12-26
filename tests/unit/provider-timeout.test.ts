import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ProviderRejectedError,
  ProviderTimeoutError,
  withProviderTimeout,
} from "@/lib/payments/provider";

afterEach(() => {
  vi.useRealTimers();
});

describe("withProviderTimeout", () => {
  it("returns the provider's answer when it comes in time", async () => {
    await expect(withProviderTimeout("orders.fetch", async () => "ok", 1000)).resolves.toBe("ok");
  });

  it("gives up after the bound with a timeout — never a refusal", async () => {
    vi.useFakeTimers();
    const pending = withProviderTimeout("orders.create", () => new Promise(() => {}), 8000);
    const assertion = expect(pending).rejects.toBeInstanceOf(ProviderTimeoutError);
    await vi.advanceTimersByTimeAsync(8000);
    await assertion;
    await expect(pending).rejects.not.toBeInstanceOf(ProviderRejectedError);
  });

  it("passes a refusal through unchanged", async () => {
    const refusal = new ProviderRejectedError("no");
    await expect(withProviderTimeout("refund", () => Promise.reject(refusal), 1000)).rejects.toBe(
      refusal,
    );
  });
});
