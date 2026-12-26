import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ $queryRaw: vi.fn() }));
vi.mock("@/lib/db", () => ({ db }));

import { GET } from "@/app/api/health/route";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("GET /api/health", () => {
  it("is 200 when the database answers, and never cached", async () => {
    db.$queryRaw.mockResolvedValue([{ "?column?": 1 }]);
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ ok: true });
  });

  it("is 503 without the reason when the database refuses", async () => {
    db.$queryRaw.mockRejectedValue(new Error("password authentication failed for user x"));
    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.text()).toBe('{"ok":false}');
  });

  it("is 503 within two seconds when the database hangs", async () => {
    db.$queryRaw.mockReturnValue(new Promise(() => undefined));
    const pending = GET();
    await vi.advanceTimersByTimeAsync(2_000);
    expect((await pending).status).toBe(503);
  });
});
