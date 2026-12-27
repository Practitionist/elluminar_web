import { Client } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";

import { compareDescriptions, describeDatabase } from "../../scripts/ci/compare-databases.mjs";

/**
 * Makes one change of each kind to the real schema, checks that the comparison names it, and undoes it. A kind that is
 * not noticed here could be lost when migrations are folded into one.
 */

const client = new Client({ connectionString: process.env.DATABASE_URL });
beforeAll(() => client.connect());
afterAll(() => client.end());

const describeNow = () => describeDatabase(async (sql) => (await client.query(sql)).rows);

async function comparedAfter(change: string) {
  await client.query("BEGIN");
  try {
    const before = await describeNow();
    await client.query(change);
    return compareDescriptions(before, await describeNow());
  } finally {
    await client.query("ROLLBACK");
  }
}

const FUNCTION = (body: string, more = "") =>
  `CREATE OR REPLACE FUNCTION reject_mutation() RETURNS trigger LANGUAGE plpgsql ${more} AS $$ ${body} $$`;
const PINNED = "SET search_path = public, pg_temp";
const TRIGGER = (more: string) => `
  DROP TRIGGER "payouts_add_up" ON "payouts";
  CREATE CONSTRAINT TRIGGER "payouts_add_up" ${more} FOR EACH ROW EXECUTE FUNCTION payout_adds_up()`;
const FOREIGN_KEY = "feature_flags_updated_by_id_fkey";

const CHANGES: Array<[what: string, change: string, named: string]> = [
  ["a table", `CREATE TABLE "extra" ("id" int)`, "NEW table public.extra"],
  ["a view", `CREATE VIEW "extra" AS SELECT 1 AS "one"`, "NEW table public.extra"],
  [
    "a table's name",
    `ALTER TABLE "feature_flags" RENAME TO "flags"`,
    "MISSING table public.feature_flags",
  ],
  ["a table's options", `ALTER TABLE "users" SET (fillfactor = 50)`, "CHANGED table public.users"],
  [
    "row-level security",
    `ALTER TABLE "users" DISABLE ROW LEVEL SECURITY`,
    "CHANGED table public.users",
  ],
  [
    "forced row-level security",
    `ALTER TABLE "users" FORCE ROW LEVEL SECURITY`,
    "CHANGED table public.users",
  ],
  ["a right on a table", `GRANT SELECT ON "users" TO PUBLIC`, "CHANGED table public.users"],
  [
    "a right on a column",
    `GRANT SELECT ("name") ON "users" TO PUBLIC`,
    "CHANGED column public.users.name",
  ],
  ["a column", `ALTER TABLE "users" ADD COLUMN "extra" int`, "NEW column public.users.extra"],
  [
    "a column's type",
    `ALTER TABLE "users" ALTER COLUMN "name" TYPE varchar(200)`,
    "CHANGED column public.users.name",
  ],
  [
    "NOT NULL",
    `ALTER TABLE "users" ALTER COLUMN "name" DROP NOT NULL`,
    "CHANGED column public.users.name",
  ],
  [
    "a default",
    `ALTER TABLE "users" ALTER COLUMN "name" SET DEFAULT 'x'`,
    "CHANGED column public.users.name",
  ],
  [
    "a collation",
    `ALTER TABLE "users" ALTER COLUMN "name" TYPE text COLLATE "C"`,
    "CHANGED column public.users.name",
  ],
  [
    "a column's options",
    `ALTER TABLE "users" ALTER COLUMN "name" SET (n_distinct = 5)`,
    "CHANGED column public.users.name",
  ],
  [
    "a column's storage",
    `ALTER TABLE "users" ALTER COLUMN "name" SET STORAGE EXTERNAL`,
    "CHANGED column public.users.name",
  ],
  [
    "a generated column",
    `ALTER TABLE "users" DROP COLUMN "ban_reason", ADD COLUMN "ban_reason" text GENERATED ALWAYS AS ("name" || '!') STORED`,
    "CHANGED column public.users.ban_reason",
  ],
  [
    "a CHECK",
    `ALTER TABLE "carts" DROP CONSTRAINT "carts_has_owner"`,
    "MISSING constraint public.carts.carts_has_owner",
  ],
  [
    "what a CHECK says",
    `ALTER TABLE "carts" DROP CONSTRAINT "carts_has_owner", ADD CONSTRAINT "carts_has_owner" CHECK (num_nonnulls("user_id", "anonymous_id") = 1)`,
    "CHANGED constraint public.carts.carts_has_owner",
  ],
  [
    "a CHECK that was not validated",
    `ALTER TABLE "users" DROP CONSTRAINT "users_email_lower_case", ADD CONSTRAINT "users_email_lower_case" CHECK ("email" = lower("email")) NOT VALID`,
    "CHANGED constraint public.users.users_email_lower_case",
  ],
  [
    "a constraint's name",
    `ALTER TABLE "feature_flags" RENAME CONSTRAINT "${FOREIGN_KEY}" TO "other"`,
    "NEW constraint public.feature_flags.other",
  ],
  [
    "a deferrable key",
    `ALTER TABLE "feature_flags" ALTER CONSTRAINT "${FOREIGN_KEY}" DEFERRABLE INITIALLY DEFERRED`,
    `CHANGED constraint public.feature_flags.${FOREIGN_KEY}`,
  ],
  [
    "an expression index",
    `DROP INDEX "coupons_code_ci_key"`,
    "MISSING index public.coupons_code_ci_key",
  ],
  [
    "an index's name",
    `ALTER INDEX "coupons_code_ci_key" RENAME TO "other"`,
    "NEW index public.other",
  ],
  [
    "NULLS NOT DISTINCT",
    `DROP INDEX "enrollments_user_id_course_id_cohort_id_key"; CREATE UNIQUE INDEX "enrollments_user_id_course_id_cohort_id_key" ON "enrollments" ("user_id", "course_id", "cohort_id")`,
    "CHANGED index public.enrollments_user_id_course_id_cohort_id_key",
  ],
  [
    "the condition of a partial index",
    `DROP INDEX "content_changes_one_open_per_course_key"; CREATE UNIQUE INDEX "content_changes_one_open_per_course_key" ON "content_changes" ("course_id")`,
    "CHANGED index public.content_changes_one_open_per_course_key",
  ],
  [
    "the order of an enum",
    `ALTER TYPE "CourseLevel" ADD VALUE 'EXTRA' BEFORE 'BEGINNER'`,
    "CHANGED enum public.CourseLevel",
  ],
  [
    "a function",
    `CREATE FUNCTION extra() RETURNS int LANGUAGE sql AS 'SELECT 1'`,
    "NEW function public.extra()",
  ],
  [
    "a function's body",
    FUNCTION("BEGIN RETURN NEW; END", PINNED),
    "CHANGED function public.reject_mutation()",
  ],
  [
    "a function's settings",
    `ALTER FUNCTION reject_mutation() RESET search_path`,
    "CHANGED function public.reject_mutation()",
  ],
  [
    "a function's volatility",
    `ALTER FUNCTION reject_mutation() STABLE`,
    "CHANGED function public.reject_mutation()",
  ],
  [
    "whose rights a function has",
    `ALTER FUNCTION reject_mutation() SECURITY DEFINER`,
    "CHANGED function public.reject_mutation()",
  ],
  [
    "a right on a function",
    `GRANT EXECUTE ON FUNCTION reject_mutation() TO PUBLIC`,
    "CHANGED function public.reject_mutation()",
  ],
  [
    "a trigger",
    `DROP TRIGGER "ledger_entries_immutable" ON "ledger_entries"`,
    "MISSING trigger public.ledger_entries.ledger_entries_immutable",
  ],
  [
    "a trigger that is switched off",
    `ALTER TABLE "ledger_entries" DISABLE TRIGGER "ledger_entries_immutable"`,
    "CHANGED trigger public.ledger_entries.ledger_entries_immutable",
  ],
  [
    "when a trigger runs",
    TRIGGER(`AFTER INSERT OR UPDATE ON "payouts"`),
    "CHANGED trigger public.payouts.payouts_add_up",
  ],
  [
    "what a trigger runs for",
    TRIGGER(`AFTER INSERT ON "payouts" DEFERRABLE INITIALLY DEFERRED`),
    "CHANGED trigger public.payouts.payouts_add_up",
  ],
  ["a policy", `CREATE POLICY "own" ON "users" USING (true)`, "NEW policy public.users.own"],
  ["a sequence", `CREATE SEQUENCE "numbers"`, "NEW sequence public.numbers"],
  ["a right on the schema", `GRANT CREATE ON SCHEMA public TO PUBLIC`, "CHANGED schema public"],
  [
    "what later tables start with",
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO PUBLIC`,
    "default access for",
  ],
  ["an extension", `CREATE EXTENSION "pg_trgm"`, "NEW extension pg_trgm"],
  [
    "a comment",
    `COMMENT ON COLUMN "users"."name" IS 'x'`,
    "NEW comment column name of table users",
  ],
  ["a kind of its own, such as a domain", `CREATE DOMAIN "code" AS text`, "NEW object type code"],
  [
    "a row",
    `INSERT INTO "feature_flags" ("id", "key", "updated_at") VALUES (gen_random_uuid(), 'extra', now())`,
    "NEW rows of public.feature_flags",
  ],
];

it("finds nothing when nothing changed", async () => {
  expect(await comparedAfter("SELECT 1")).toEqual({ differences: [], reordered: [] });
});

it.each(CHANGES)("notices %s", async (_what, change, named) => {
  const { differences } = await comparedAfter(change);
  expect(differences.map((d) => d.split("\n")[0]).join("\n")).toContain(named);
});

it("sees no difference where there is none", async () => {
  expect((await comparedAfter("SELECT 1")).differences).toEqual([]);
  // The stamp that Postgres puts on a new column is not one either.
  const again = `CREATE TABLE "extra" ("id" int); DROP TABLE "extra"`;
  expect((await comparedAfter(again)).differences).toEqual([]);
});

it("reports columns in another order, and does not count them as a difference", async () => {
  const again = `ALTER TABLE "feature_flags" DROP COLUMN "description", ADD COLUMN "description" text`;
  expect(await comparedAfter(again)).toEqual({
    differences: [],
    reordered: ["public.feature_flags"],
  });
});
