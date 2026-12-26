import { describe, expect, it, vi } from "vitest";

import { sendInvitationsPaced } from "@/lib/enterprise/invitation-mail";

const mail = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    to: `person-${i}@example.test`,
    token: `token-${i}`,
    organizationName: "Org",
    inviterName: "Owner",
  }));

describe("sendInvitationsPaced", () => {
  it("never has more than four sends in flight, and pauses between batches", async () => {
    let inFlight = 0;
    let peak = 0;
    const wait = vi.fn(async () => {});
    const result = await sendInvitationsPaced(mail(10), {
      wait,
      send: async () => {
        peak = Math.max(peak, ++inFlight);
        await Promise.resolve();
        inFlight--;
      },
    });
    expect(result).toEqual({ sent: 10, failed: 0 });
    expect(peak).toBe(4);
    expect(wait).toHaveBeenCalledTimes(2);
  });

  it("one refused address does not stop the rest", async () => {
    const send = vi.fn(async (m: { to: string }) => {
      if (m.to.startsWith("person-1@")) throw new Error("refused");
    });
    const result = await sendInvitationsPaced(mail(6), { send, wait: async () => {} });
    expect(send).toHaveBeenCalledTimes(6);
    expect(result).toEqual({ sent: 5, failed: 1 });
  });
});
