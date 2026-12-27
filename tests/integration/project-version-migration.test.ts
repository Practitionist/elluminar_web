import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { db } from "@/lib/db";

import { databaseMessage } from "./support/database-error";

/** Replays the conversion of 20261230000000_project_versions over rows of the old shape. */

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = uuid(1);
const at = (day: number) => `2026-12-${String(day).padStart(2, "0")}T00:00:00Z`;

/** The tables as they were, with the columns, keys and rules that the conversion reads or removes. */
const BEFORE = [
  `CREATE SCHEMA "versions_before"`,
  `SET LOCAL search_path = "versions_before"`,
  `CREATE FUNCTION nothing() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$`,
  `CREATE TYPE "PublishStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'PUBLISHED', 'ARCHIVED')`,
  `CREATE TABLE "rubrics" ("id" uuid PRIMARY KEY)`,
  `CREATE TABLE "projects" (
     "id" uuid PRIMARY KEY, "organization_id" uuid NOT NULL, "status" "PublishStatus" NOT NULL,
     "brief" text NOT NULL, "rubric_id" uuid NOT NULL CONSTRAINT "projects_rubric_id_fkey" REFERENCES "rubrics",
     "included_reviews" int NOT NULL, "approved_reviews" int, "steps_version" int NOT NULL, "published_at" timestamptz(3),
     "created_at" timestamptz(3) NOT NULL, "updated_at" timestamptz(3) NOT NULL,
     CONSTRAINT "projects_included_reviews_range" CHECK ("included_reviews" BETWEEN 2 AND 10),
     UNIQUE ("organization_id", "id"))`,
  `CREATE TABLE "project_steps" (
     "id" uuid PRIMARY KEY, "organization_id" uuid NOT NULL, "project_id" uuid NOT NULL, "title" text NOT NULL,
     "description" text NOT NULL, "deliverables" text[] DEFAULT ARRAY[]::text[], "position" int NOT NULL,
     "version" int NOT NULL CONSTRAINT "project_steps_version_positive" CHECK ("version" > 0), "expected_week" int,
     "is_review_checkpoint" boolean NOT NULL DEFAULT false, "created_at" timestamptz(3) NOT NULL DEFAULT now(),
     "updated_at" timestamptz(3) NOT NULL DEFAULT now(), UNIQUE ("project_id", "id"),
     CONSTRAINT "project_steps_organization_id_project_id_fkey"
       FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects" ("organization_id", "id"))`,
  `CREATE TABLE "order_items" (
     "id" uuid PRIMARY KEY, "item_type" text NOT NULL, "project_id" uuid, "steps_version" int,
     "rubric_id" uuid CONSTRAINT "order_items_rubric_id_fkey" REFERENCES "rubrics", "included_reviews" int, "brief" text,
     "created_at" timestamptz(3) NOT NULL,
     CONSTRAINT "order_items_project_terms" CHECK (num_nonnulls("included_reviews", "steps_version", "rubric_id", "brief") IN (0, 4)))`,
  `CREATE TABLE "project_runs" (
     "id" uuid PRIMARY KEY, "project_id" uuid NOT NULL, "order_item_id" uuid, "steps_version" int NOT NULL,
     "rubric_id" uuid NOT NULL CONSTRAINT "project_runs_rubric_id_fkey" REFERENCES "rubrics",
     "included_reviews" int NOT NULL, "brief" text NOT NULL, "extra_reviews" int NOT NULL DEFAULT 0,
     "created_at" timestamptz(3) NOT NULL,
     CONSTRAINT "project_runs_reviews_range" CHECK ("included_reviews" >= 2 AND "extra_reviews" >= 0))`,
  `CREATE UNIQUE INDEX "project_runs_project_id_id_key" ON "project_runs" ("project_id", "id")`,
  `CREATE TABLE "step_submissions" (
     "id" uuid PRIMARY KEY, "project_run_id" uuid NOT NULL, "project_id" uuid NOT NULL, "project_step_id" uuid NOT NULL,
     CONSTRAINT "step_submissions_project_id_project_run_id_fkey"
       FOREIGN KEY ("project_id", "project_run_id") REFERENCES "project_runs" ("project_id", "id"),
     CONSTRAINT "step_submissions_project_id_project_step_id_fkey"
       FOREIGN KEY ("project_id", "project_step_id") REFERENCES "project_steps" ("project_id", "id"))`,
  `CREATE TRIGGER "project_runs_terms_immutable" BEFORE UPDATE OF "steps_version" ON "project_runs"
     FOR EACH ROW EXECUTE FUNCTION nothing()`,
  `CREATE TRIGGER "projects_rubric_owner" BEFORE INSERT ON "projects" FOR EACH ROW EXECUTE FUNCTION nothing()`,
];

type Terms = [stepsVersion: number, rubric: number, reviews: number, brief: string];
const terms = ([v, r, n, b]: Terms) => `${v}, '${uuid(r)}', ${n}, '${b}'`;
const project = (id: number, status: string, t: Terms, published: number | null) =>
  `INSERT INTO "projects" ("id", "organization_id", "status", "steps_version", "rubric_id", "included_reviews", "brief",
     "published_at", "created_at", "updated_at")
   VALUES ('${uuid(id)}', '${ORG}', '${status}', ${terms(t)}, ${published ? `'${at(published)}'` : "NULL"}, '${at(1)}', '${at(20)}')`;
const step = (id: number, projectId: number, version: number, title: string, position = 0) =>
  `INSERT INTO "project_steps" ("id", "organization_id", "project_id", "version", "title", "description", "deliverables", "position")
   VALUES ('${uuid(id)}', '${ORG}', '${uuid(projectId)}', ${version}, '${title}', '', ARRAY['repo'], ${position})`;
const item = (id: number, projectId: number | null, t: Terms | null, day: number) =>
  `INSERT INTO "order_items" ("id", "item_type", "project_id", "created_at", "steps_version", "rubric_id", "included_reviews", "brief")
   VALUES ('${uuid(id)}', '${projectId ? "PROJECT" : "COURSE"}', ${projectId ? `'${uuid(projectId)}'` : "NULL"}, '${at(day)}',
     ${t ? terms(t) : "NULL, NULL, NULL, NULL"})`;
const run = (id: number, projectId: number, itemId: number | null, t: Terms, day: number) =>
  `INSERT INTO "project_runs" ("id", "project_id", "order_item_id", "created_at", "steps_version", "rubric_id", "included_reviews", "brief")
   VALUES ('${uuid(id)}', '${uuid(projectId)}', ${itemId ? `'${uuid(itemId)}'` : "NULL"}, '${at(day)}', ${terms(t)})`;
const work = (id: number, runId: number, projectId: number, stepId: number) =>
  `INSERT INTO "step_submissions" VALUES ('${uuid(id)}', '${uuid(runId)}', '${uuid(projectId)}', '${uuid(stepId)}')`;

/** Parts 1 to 3: the guards of part 4 name functions of the public schema and have their own tests. */
const statements = () =>
  readFileSync("prisma/migrations/20261230000000_project_versions/migration.sql", "utf8")
    .split("-- ─── Part 4")[0]!
    .replace(/^\s*--.*$/gm, "")
    .split(/;\s*(?:\n|$)/)
    .filter((statement) => statement.trim());

const undo = new Error("undo");
async function replay<T>(
  rows: string[],
  read: (sql: <R>(query: string) => Promise<R[]>) => Promise<T>,
) {
  let result: T | undefined;
  await db
    .$transaction(
      async (tx) => {
        for (const statement of [...BEFORE, ...rows, ...statements()]) {
          await tx.$executeRawUnsafe(statement);
        }
        result = await read((query) => tx.$queryRawUnsafe(query));
        throw undo;
      },
      { timeout: 20_000 },
    )
    .catch((err: unknown) => {
      if (err !== undo) throw err;
    });
  return result!;
}

describe("the migration that gives versions their own table", () => {
  it("makes one version per different set of terms and points everything at the right one", async () => {
    const rubrics = [90, 91].map((r) => `INSERT INTO "rubrics" VALUES ('${uuid(r)}')`);
    const after = await replay(
      [
        ...rubrics,
        // 10: on sale, edited twice since the first sale. Steps 2 were never sold; 1 were sold with two briefs.
        project(10, "PUBLISHED", [3, 91, 3, "now"], 15),
        step(100, 10, 1, "Old A"),
        step(101, 10, 1, "Old B", 1),
        step(102, 10, 2, "Never sold"),
        step(103, 10, 3, "New"),
        item(200, 10, [1, 90, 2, "first"], 3),
        run(300, 10, 200, [1, 90, 2, "first"], 4),
        run(301, 10, null, [1, 90, 2, "second"], 5),
        // An old run can have more than ten reviews.
        run(302, 10, null, [1, 90, 13, "second"], 6),
        run(303, 10, null, [3, 91, 3, "now"], 16),
        work(400, 300, 10, 100),
        work(401, 301, 10, 101),
        work(402, 303, 10, 103),
        // An order from before the terms were copied, and a course.
        item(201, 10, null, 7),
        run(304, 10, 201, [1, 90, 2, "second"], 7),
        item(202, null, null, 7),
        // 11: a draft nobody bought. 12: waits for staff. 13: edited after a sale and waits.
        project(11, "DRAFT", [1, 90, 2, "draft"], null),
        step(110, 11, 1, "Draft"),
        project(12, "IN_REVIEW", [1, 90, 2, "waiting"], null),
        project(13, "IN_REVIEW", [2, 90, 3, "edited"], 2),
        step(130, 13, 1, "Sold"),
        step(131, 13, 2, "Edited"),
        run(310, 13, null, [1, 90, 2, "sold"], 3),
        // 14: waits for staff again, unchanged since somebody got it.
        project(14, "IN_REVIEW", [1, 90, 2, "same"], 2),
        run(311, 14, null, [1, 90, 2, "same"], 3),
      ],
      async (sql) => ({
        versions: await sql<Record<string, unknown>>(
          `SELECT p."id" AS "project", v."number", v."brief", v."rubric_id" AS "rubric", v."included_reviews" AS "reviews",
                  v."approved_at" IS NOT NULL AS "approved", v."submitted_at" IS NOT NULL AS "submitted",
                  p."published_version_id" IS NOT DISTINCT FROM v."id" AS "published", p."status"::text AS "status",
                  ARRAY(SELECT s."title" || ':' || s."deliverables"[1] FROM "project_steps" s
                        WHERE s."project_version_id" = v."id" ORDER BY s."position") AS "steps"
           FROM "project_versions" v JOIN "projects" p ON p."id" = v."project_id" ORDER BY p."id", v."number"`,
        ),
        runs: await sql<{ id: string; number: number }>(
          `SELECT r."id", v."number" FROM "project_runs" r JOIN "project_versions" v ON v."id" = r."project_version_id" ORDER BY r."id"`,
        ),
        items: await sql<{ id: string; number: number | null }>(
          `SELECT i."id", v."number" FROM "order_items" i LEFT JOIN "project_versions" v ON v."id" = i."project_version_id" ORDER BY i."id"`,
        ),
        work: await sql<{ id: string; title: string; number: number; same_row: boolean }>(
          `SELECT w."id", s."title", v."number", s."id" IN ('${uuid(100)}', '${uuid(101)}', '${uuid(103)}') AS "same_row"
           FROM "step_submissions" w JOIN "project_steps" s ON s."id" = w."project_step_id"
           JOIN "project_versions" v ON v."id" = s."project_version_id" ORDER BY w."id"`,
        ),
        steps: await sql<{ n: number }>(`SELECT count(*)::int AS "n" FROM "project_steps"`),
      }),
    );

    const version = (
      projectId: number,
      number: number,
      [, rubric, reviews, brief]: Terms,
      state: { approved: boolean; submitted: boolean; published: boolean; status: string },
      steps: string[],
    ) => ({
      project: uuid(projectId),
      number,
      brief,
      rubric: uuid(rubric),
      reviews,
      ...state,
      steps: steps.map((s) => `${s}:repo`),
    });
    const sold = { approved: true, submitted: true, published: false, status: "PUBLISHED" };
    const open = { approved: false, submitted: false, published: false, status: "DRAFT" };
    expect(after.versions).toEqual([
      version(10, 1, [1, 90, 2, "first"], sold, ["Old A", "Old B"]),
      version(10, 2, [1, 90, 2, "second"], sold, ["Old A", "Old B"]),
      version(10, 3, [1, 90, 13, "second"], sold, ["Old A", "Old B"]),
      version(10, 4, [3, 91, 3, "now"], { ...sold, published: true }, ["New"]),
      version(11, 1, [1, 90, 2, "draft"], open, ["Draft"]),
      version(12, 1, [1, 90, 2, "waiting"], { ...open, submitted: true }, []),
      version(13, 1, [1, 90, 2, "sold"], { ...sold, published: true, status: "DRAFT" }, ["Sold"]),
      version(13, 2, [2, 90, 3, "edited"], { ...open, submitted: true }, ["Edited"]),
      version(14, 1, [1, 90, 2, "same"], { ...sold, published: true, status: "DRAFT" }, []),
    ]);
    expect(after.runs.map((r) => r.number)).toEqual([1, 2, 3, 4, 2, 1, 1]);
    expect(after.items.map((i) => i.number)).toEqual([1, 2, null]);
    expect(after.work).toEqual([
      { id: uuid(400), title: "Old A", number: 1, same_row: true },
      // Moved to the copy that belongs to the version of its run.
      { id: uuid(401), title: "Old B", number: 2, same_row: false },
      { id: uuid(402), title: "New", number: 4, same_row: true },
    ]);
    // Three versions with two steps each, and one each for four others.
    expect(after.steps[0]!.n).toBe(10);
  });

  it("stops at work handed in to a step that the run never had", async () => {
    const refused = await replay(
      [
        `INSERT INTO "rubrics" VALUES ('${uuid(90)}')`,
        project(10, "PUBLISHED", [2, 90, 2, "now"], 15),
        step(100, 10, 1, "Old"),
        step(101, 10, 2, "New"),
        run(300, 10, null, [1, 90, 2, "first"], 4),
        work(400, 300, 10, 101),
      ],
      async () => null,
    ).then(() => "accepted", databaseMessage);
    expect(refused).toMatch(/project_version_id/);
  });
});
