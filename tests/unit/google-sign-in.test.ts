import { describe, expect, it, vi } from "vitest";

import { googleSignInOn } from "@/lib/auth/google";

const env = vi.hoisted(() => ({}) as Record<string, string | undefined>);
vi.mock("@/env", () => ({ env }));

describe("the Google button", () => {
  it("is there only with both keys", () => {
    expect(googleSignInOn()).toBe(false);
    env.GOOGLE_CLIENT_ID = "id";
    expect(googleSignInOn()).toBe(false);
    env.GOOGLE_CLIENT_SECRET = "secret";
    expect(googleSignInOn()).toBe(true);
  });
});
