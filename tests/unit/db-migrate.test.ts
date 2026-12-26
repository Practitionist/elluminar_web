import { describe, expect, it } from "vitest";

import { type MigrationRow, notReady, skipReason } from "../../scripts/ci/database-ready.mjs";
import { readPlan, targetRefusal } from "../../scripts/ci/db-migrate.mjs";

const DEV = "abcdefghijklmnopqrst";
const PROD = "tsrqponmlkjihgfedcba";
const HOST = "aws-0-ap-south-1.pooler.supabase.com";
const url = (user: string, rest = `${HOST}:5432/postgres`) => `postgresql://${user}:pw@${rest}`;

describe("readPlan", () => {
  it("lists new migrations in the order they are applied", () => {
    const diff = [
      "A\tprisma/migrations/20270102000000_b/migration.sql",
      "A\tprisma/migrations/0_init/migration.sql",
      "A\tprisma/migrations/migration_lock.toml",
      "",
    ].join("\n");
    expect(readPlan(diff)).toEqual({ pending: ["0_init", "20270102000000_b"], changed: [] });
  });

  it("reports an edited and a deleted migration", () => {
    const edited = "prisma/migrations/0_init/migration.sql";
    const deleted = "prisma/migrations/20270102000000_b/migration.sql";
    expect(readPlan(`M\t${edited}\nD\t${deleted}\n`).changed).toEqual([edited, deleted]);
  });

  it("finds nothing in an empty diff", () => {
    expect(readPlan("")).toEqual({ pending: [], changed: [] });
  });
});

describe("targetRefusal", () => {
  it("accepts this environment's session pooler address", () => {
    expect(targetRefusal(url(`postgres.${DEV}`), DEV, PROD)).toBeNull();
    expect(targetRefusal(url(`postgres.${DEV}`), DEV, "")).toBeNull();
  });

  it.each([
    ["another project", url(`postgres.${PROD}`), "another project"],
    ["the transaction pooler", url(`postgres.${DEV}`, `${HOST}:6543/postgres`), "session pooler"],
    ["the direct host", url("postgres", `db.${DEV}.supabase.co:5432/postgres`), "session pooler"],
    [
      "a look-alike host",
      url(`postgres.${DEV}`, "pooler.supabase.com.example.org:5432/postgres"),
      "session pooler",
    ],
    ["another database", url(`postgres.${DEV}`, `${HOST}:5432/other`), "must name the database"],
    [
      "a redirecting option",
      `${url(`postgres.${DEV}`)}?host=example.org`,
      "after the database name",
    ],
    [
      "the unfilled placeholder",
      `postgresql://postgres.${DEV}:[YOUR-PASSWORD]@${HOST}:5432/postgres`,
      "no password",
    ],
    ["a missing secret", "", "not set"],
    ["text that is no address", "hello", "not a valid address"],
  ])("refuses %s, without repeating the address", (_case, address, message) => {
    const refusal = targetRefusal(address, DEV, PROD);
    expect(refusal).toContain(message);
    expect(refusal).not.toContain(DEV);
    expect(refusal).not.toContain(PROD);
  });

  it("refuses a bad reference, and one shared by both environments", () => {
    expect(targetRefusal(url(`postgres.${DEV}`), "short", PROD)).toContain("project reference");
    expect(targetRefusal(url(`postgres.${DEV}`), DEV, DEV)).toContain("must differ");
  });
});

describe("skipReason", () => {
  const DATABASE_URL = "postgresql://localhost/x";

  it("checks production and the dev branch", () => {
    expect(skipReason({ VERCEL_ENV: "production", DATABASE_URL })).toBeNull();
    expect(
      skipReason({ VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "dev", DATABASE_URL }),
    ).toBeNull();
  });

  it("checks when Vercel does not say which environment it is", () => {
    expect(skipReason({ DATABASE_URL })).toBeNull();
  });

  it("skips a pull request preview, and a site with no database yet", () => {
    expect(
      skipReason({ VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "feat/x", DATABASE_URL }),
    ).toContain("preview");
    expect(skipReason({ VERCEL_ENV: "production" })).toContain("no database");
  });
});

describe("notReady", () => {
  const row = (name: string, over: Partial<MigrationRow> = {}): MigrationRow => ({
    name,
    finished: true,
    rolledBack: false,
    ...over,
  });

  it("passes when everything is applied, also when the database is ahead", () => {
    expect(notReady(["a"], [row("a")])).toBeNull();
    expect(notReady(["a"], [row("a"), row("b")])).toBeNull();
  });

  it("stops while a migration is missing or was rolled back", () => {
    expect(notReady(["a", "b"], [row("a")])).toContain("waiting for: b");
    expect(notReady(["a"], [])).toContain("waiting for: a");
    expect(notReady(["a"], [row("a", { finished: false, rolledBack: true })])).toContain("waiting");
  });

  it("stops after a failure, and passes once it was rolled back and applied again", () => {
    const failed = row("b", { finished: false });
    expect(notReady(["a"], [row("a"), failed])).toContain("failed or is still running: b");
    const retried = [row("a"), row("b", { finished: false, rolledBack: true }), row("b")];
    expect(notReady(["a", "b"], retried)).toBeNull();
  });
});
