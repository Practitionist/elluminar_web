import { afterEach, describe, expect, it, vi } from "vitest";

async function withContext(value: string | undefined) {
  vi.resetModules();
  if (value === undefined) {
    delete process.env.NEXT_PUBLIC_VERCEL_ENV;
    delete process.env.VERCEL_ENV;
  } else {
    process.env.NEXT_PUBLIC_VERCEL_ENV = value;
  }
  return import("@/lib/deploy-context");
}

afterEach(() => {
  delete process.env.NEXT_PUBLIC_VERCEL_ENV;
  delete process.env.VERCEL_ENV;
});

describe("previewContextLabel", () => {
  it("labels previews", async () => {
    expect((await withContext("preview")).previewContextLabel()).toContain("not production");
  });

  it("says nothing in production or when the value is missing or unrecognised", async () => {
    expect((await withContext("production")).previewContextLabel()).toBeNull();
    expect((await withContext(undefined)).previewContextLabel()).toBeNull();
    expect((await withContext("")).previewContextLabel()).toBeNull();
    expect((await withContext("development")).previewContextLabel()).toBeNull();
  });

  it("exposes no way to widen access by deploy context", async () => {
    // The preview bypass (`showAllSurfaces`) is gone on purpose. If it comes
    // back under any name that returns a boolean, this is the test to read.
    const mod = await withContext("preview");
    expect(Object.keys(mod).sort()).toEqual(["deployContext", "previewContextLabel"]);
  });
});
