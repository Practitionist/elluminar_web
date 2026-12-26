import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { describe, expect, it } from "vitest";

import { noindexRules, vercelBuildEnv, vercelPreviewOrigins } from "@/lib/vercel-build-env";

const preview = {
  VERCEL: "1",
  VERCEL_ENV: "preview",
  VERCEL_GIT_COMMIT_REF: "feat/x",
  VERCEL_BRANCH_URL: "app-git-feat-x.vercel.app",
  VERCEL_URL: "app-abc123.vercel.app",
  VERCEL_PROJECT_PRODUCTION_URL: "elluminar.com",
};

describe("vercelBuildEnv", () => {
  it("changes nothing off Vercel", () => {
    expect(vercelBuildEnv({ VERCEL_ENV: "production", NEXT_PUBLIC_APP_URL: "https://a.b" })).toEqual({});
  });

  it("gives a pull request its branch URL and marks it a preview", () => {
    expect(vercelBuildEnv(preview)).toEqual({
      NEXT_PUBLIC_VERCEL_ENV: "preview",
      NEXT_PUBLIC_APP_URL: "https://app-git-feat-x.vercel.app",
    });
  });

  it("treats `dev` as a preview, and lets an explicit URL win", () => {
    expect(
      vercelBuildEnv({
        ...preview,
        VERCEL_GIT_COMMIT_REF: "dev",
        NEXT_PUBLIC_APP_URL: "https://dev.elluminar.com",
      }),
    ).toEqual({
      NEXT_PUBLIC_VERCEL_ENV: "preview",
      NEXT_PUBLIC_APP_URL: "https://dev.elluminar.com",
    });
  });

  it("uses the production domain in production", () => {
    expect(vercelBuildEnv({ ...preview, VERCEL_ENV: "production" })).toEqual({
      NEXT_PUBLIC_VERCEL_ENV: "production",
      NEXT_PUBLIC_APP_URL: "https://elluminar.com",
    });
  });

  it("claims no context for an unrecognised environment", () => {
    // Email goes live to everyone only in `production`: never guess it.
    expect(vercelBuildEnv({ VERCEL: "1", VERCEL_ENV: "development" })).toEqual({});
  });
});

describe("vercelPreviewOrigins", () => {
  it("trusts only this deployment's own addresses, and only on a preview", () => {
    expect(vercelPreviewOrigins(preview)).toEqual([
      "https://app-git-feat-x.vercel.app",
      "https://app-abc123.vercel.app",
    ]);
    expect(vercelPreviewOrigins({ ...preview, VERCEL_ENV: "production" })).toEqual([]);
    expect(vercelPreviewOrigins({})).toEqual([]);
  });
});

describe("noindexRules", () => {
  it("hides every response outside production", () => {
    for (const VERCEL_ENV of ["preview", "development", undefined]) {
      const [rule] = noindexRules({ VERCEL_ENV });
      expect(rule.source).toBe("/(.*)");
      expect(rule).not.toHaveProperty("has");
      expect(rule.headers).toEqual([{ key: "X-Robots-Tag", value: "noindex, nofollow" }]);
    }
  });

  it("hides only the *.vercel.app addresses in production", () => {
    const [rule] = noindexRules({ VERCEL_ENV: "production" });
    // Next matches a `host` value as an anchored regular expression.
    const host = new RegExp(`^${rule.has?.[0].value}$`);
    expect(host.test("elluminar.vercel.app")).toBe(true);
    expect(host.test("elluminar.com")).toBe(false);
    expect(host.test("vercel.app.example.com")).toBe(false);
  });
});

describe("the pg version", () => {
  it("is the one @prisma/adapter-pg uses", async () => {
    // The adapter checks `instanceof Pool`. With a second copy of `pg` installed the check
    // fails, and the adapter reads our pool as a config object and ignores the connection
    // string. `pg` is pinned exactly in package.json for this reason.
    const pool = new Pool({ connectionString: "postgresql://u:p@localhost:5432/x" });
    const adapter = new PrismaPg(pool) as unknown as { externalPool: Pool | null };
    expect(adapter.externalPool).toBe(pool);
    await pool.end();
  });
});
