import { describe, expect, it } from "vitest";

import { databaseMessage } from "./support/database-error";
import { replayMigration } from "./support/replay-migration";

/** Replays the first two parts of 20270104000000_marking_evidence_and_buyers over rows of the old shape. */

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const VERSION = 1;
const RUN = 10;
const [REVIEWED, ALSO_REVIEWED, SELF_CHECK] = [21, 22, 23] as const;

/** The tables as they were, with the columns that the conversion reads, changes or points at. */
const BEFORE = [
  `CREATE SCHEMA "evidence_before"`,
  `SET LOCAL search_path = "evidence_before"`,
  `CREATE TYPE "LiveProvider" AS ENUM ('EXTERNAL_LINK', 'FERMION')`,
  `CREATE TYPE "VideoProvider" AS ENUM ('EXTERNAL', 'FERMION')`,
  `CREATE TYPE "WebhookProvider" AS ENUM ('RAZORPAY', 'FERMION')`,
  `CREATE TABLE "live_sessions" ("id" uuid PRIMARY KEY, "provider" "LiveProvider" NOT NULL DEFAULT 'EXTERNAL_LINK',
     "join_url" text, CONSTRAINT "live_sessions_join_link" CHECK ("provider" <> 'EXTERNAL_LINK' OR "join_url" IS NOT NULL))`,
  `CREATE TABLE "video_assets" ("id" uuid PRIMARY KEY, "provider" "VideoProvider" NOT NULL DEFAULT 'EXTERNAL')`,
  `CREATE TABLE "webhook_events" ("id" uuid PRIMARY KEY, "provider" "WebhookProvider" NOT NULL, "mode" text,
     CONSTRAINT "webhook_events_mode_matches_provider" CHECK (("provider" = 'RAZORPAY') = ("mode" IS NOT NULL)))`,
  `CREATE TABLE "lessons" ("id" uuid PRIMARY KEY, "lab_ref" text)`,
  `CREATE TABLE "project_runs" ("id" uuid PRIMARY KEY, "project_version_id" uuid NOT NULL)`,
  `CREATE TABLE "project_steps" ("id" uuid PRIMARY KEY, "project_version_id" uuid NOT NULL, "is_review_checkpoint" boolean NOT NULL)`,
  `CREATE TABLE "step_submissions" ("id" uuid PRIMARY KEY, "project_run_id" uuid NOT NULL, "project_step_id" uuid NOT NULL,
     "submitted_at" timestamptz(3) NOT NULL, UNIQUE ("project_run_id", "id"))`,
  `CREATE TABLE "project_reviews" ("id" uuid PRIMARY KEY, "project_run_id" uuid NOT NULL, "step_submission_id" uuid,
     "kind" text NOT NULL, "status" text NOT NULL, "completed_at" timestamptz(3), UNIQUE ("project_run_id", "id"))`,
  `INSERT INTO "project_runs" VALUES ('${uuid(RUN)}', '${uuid(VERSION)}')`,
];
const steps = [
  [REVIEWED, true],
  [ALSO_REVIEWED, true],
  [SELF_CHECK, false],
].map(([id, reviewed]) => `INSERT INTO "project_steps" VALUES ('${uuid(id as number)}', '${uuid(VERSION)}', ${reviewed})`);

const migration = {
  folder: "20270104000000_marking_evidence_and_buyers",
  until: "-- ─── Part 3",
  before: BEFORE,
};
const handIn = (id: number, step: number, day: number) =>
  `INSERT INTO "step_submissions" VALUES ('${uuid(id)}', '${uuid(RUN)}', '${uuid(step)}', '2027-01-${String(day).padStart(2, "0")}')`;
const review = (id: number, kind: string, day: number | null, submission: number | null = null) =>
  `INSERT INTO "project_reviews" VALUES ('${uuid(id)}', '${uuid(RUN)}', ${submission ? `'${uuid(submission)}'` : "NULL"}, '${kind}',
     ${day ? `'COMPLETED', '2027-01-${String(day).padStart(2, "0")}'` : `'PENDING', NULL`})`;

describe("the migration that records what a review was about", () => {
  const convert = async (rows: string[]) =>
    (
      await replayMigration(migration, rows, (sql) =>
        sql<{ review: string; work: string }>(
          `SELECT "project_review_id"::text AS "review", "step_submission_id"::text AS "work"
           FROM "reviewed_submissions" ORDER BY 1, 2`,
        ),
      )
    ).map((r) => [Number(r.review.slice(-3)), Number(r.work.slice(-3))]);

  it("takes the hand-in of a step review, and for a final marking those of the steps a mentor marks", async () => {
    const rows = await convert([
      ...steps,
      handIn(101, REVIEWED, 1),
      handIn(102, ALSO_REVIEWED, 2),
      handIn(103, SELF_CHECK, 2),
      // After the marking, so it is not what was marked.
      handIn(104, ALSO_REVIEWED, 9),
      review(201, "MENTOR_CHECKPOINT", 3, 101),
      review(202, "MENTOR_CHECKPOINT", null, 102),
      review(203, "MENTOR_FINAL", 5),
    ]);
    expect(rows).toEqual([[201, 101], [203, 101], [203, 102]]);
  });

  it("records nothing for a final marking when a step was handed in twice before it", async () => {
    const rows = await convert([
      ...steps,
      handIn(101, REVIEWED, 1),
      handIn(102, ALSO_REVIEWED, 1),
      handIn(103, ALSO_REVIEWED, 3),
      review(201, "MENTOR_CHECKPOINT", 2, 102),
      review(203, "MENTOR_FINAL", 5),
    ]);
    expect(rows).toEqual([[201, 102]]);
  });

  it("stops at a row that still names Fermion, instead of turning it into something else", async () => {
    const video = `INSERT INTO "video_assets" VALUES ('${uuid(1)}', 'FERMION')`;
    await expect(convert([video])).rejects.toSatisfy((e: unknown) =>
      /invalid input value for enum/.test(databaseMessage(e)),
    );
  });
});
