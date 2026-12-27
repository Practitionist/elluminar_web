import { describe, expect, it } from "vitest";

import { formatIstDate, istDay } from "@/lib/ist";

import { replayMigration } from "./support/replay-migration";

/** Replays the conversion of 20270101000000_day_credits_and_notice_keys over rows of the old shape. */

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = (day: number, hour = 6) =>
  new Date(Date.UTC(2027, 8, day, hour)).toISOString();
const RUN = 10;
const STUDENT = 1;
const MENTOR = 2;
const STAFF = 3;

/** The tables as they were, with the columns that the conversion reads, changes or points at. */
const BEFORE = [
  `CREATE SCHEMA "credits_before"`,
  `SET LOCAL search_path = "credits_before"`,
  `CREATE TABLE "users" ("id" uuid PRIMARY KEY)`,
  `CREATE TABLE "refunds" ("id" uuid PRIMARY KEY)`,
  `CREATE TABLE "organizations" ("id" uuid PRIMARY KEY, "display_name" text NOT NULL)`,
  `CREATE TABLE "licenses" ("id" uuid PRIMARY KEY, "organization_id" uuid NOT NULL, "basis" text NOT NULL, "ends_at" timestamptz(3) NOT NULL)`,
  `CREATE TABLE "license_seats" ("id" uuid PRIMARY KEY, "license_id" uuid NOT NULL, "user_id" uuid)`,
  `CREATE TABLE "payment_disputes" ("id" uuid PRIMARY KEY, "provider_dispute_ref" text NOT NULL)`,
  `CREATE TABLE "project_runs" ("id" uuid PRIMARY KEY, "user_id" uuid NOT NULL, "due_at" timestamptz(3),
     "due_date_extended_at" timestamptz(3), "final_marking_due_at" timestamptz(3))`,
  `CREATE TABLE "project_reviews" ("id" uuid PRIMARY KEY, "project_run_id" uuid NOT NULL, "due_at" timestamptz(3))`,
  `CREATE TABLE "audit_logs" ("id" uuid PRIMARY KEY, "actor_id" uuid, "action" text NOT NULL, "entity_type" text NOT NULL,
     "entity_id" text NOT NULL, "created_at" timestamptz(3) NOT NULL)`,
  `CREATE TABLE "audit_log_changes" ("id" uuid PRIMARY KEY DEFAULT gen_random_uuid(), "audit_log_id" uuid NOT NULL,
     "field" text NOT NULL, "before" text, "after" text)`,
  `CREATE TABLE "notifications" ("id" uuid PRIMARY KEY, "user_id" uuid NOT NULL, "title" text NOT NULL, "body" text,
     "action_url" text, "created_at" timestamptz(3) NOT NULL)`,
  ...[STUDENT, MENTOR, STAFF].map((id) => `INSERT INTO "users" VALUES ('${uuid(id)}')`),
];

const run = (id: number, dueAt: string, extendedAt: string | null = null) =>
  `INSERT INTO "project_runs" ("id", "user_id", "due_at", "due_date_extended_at")
   VALUES ('${uuid(id)}', '${uuid(STUDENT)}', '${dueAt}', ${extendedAt ? `'${extendedAt}'` : "NULL"})`;

type Change = [field: string, before: string | null, after: string];
const audit = (
  id: number,
  action: string,
  when: string,
  changes: Change[],
  { runId = RUN, actor = STAFF, type = "ProjectRun" } = {},
) => [
  `INSERT INTO "audit_logs" VALUES ('${uuid(id)}', '${uuid(actor)}', '${action}', '${type}', '${uuid(runId)}', '${when}')`,
  ...changes.map(
    ([field, before, after]) =>
      `INSERT INTO "audit_log_changes" ("audit_log_id", "field", "before", "after")
       VALUES ('${uuid(id)}', '${field}', ${before ? `'${before}'` : "NULL"}, '${after}')`,
  ),
];
const GIVEN = "project.due_date.days_given_back";

const notice = (id: number, user: number, title: string, body: string, url: string, when = at(1)) =>
  `INSERT INTO "notifications" VALUES ('${uuid(id)}', '${uuid(user)}', '${title}', '${body}', '${url}', '${when}')`;

const migration = {
  folder: "20270101000000_day_credits_and_notice_keys",
  until: "-- ─── Part 4",
  before: BEFORE,
};

describe("the migration that gives added days their own table", () => {
  const convert = (rows: string[]) =>
    replayMigration(migration, rows, (sql) =>
      sql<Record<string, unknown>>(
        `SELECT "project_run_id" AS "run", "reason"::text, "days", "from_day"::text AS "from", "to_day"::text AS "to",
                "given_by_id" AS "by", "taken_back_at" AS "back"
         FROM "project_day_credits" ORDER BY "created_at", "project_run_id", "from_day"`,
      ),
    );

  it("turns every wait into a row, also under the old name, and marks what was taken back", async () => {
    const rows = await convert([
      run(RUN, at(20)),
      ...audit(100, GIVEN, at(1), [
        ["reason", null, "LATE_REVIEW"],
        ["days", null, "2027-09-01/2027-09-02"],
        ["days", null, "2027-09-05/2027-09-05"],
      ], { type: "ProjectInstance", actor: MENTOR }),
      ...audit(101, GIVEN, at(2), [["reason", null, "MISSED_KICKOFF"], ["days", null, "2027-09-01/2027-09-10"]]),
      ...audit(102, GIVEN, at(3), [["reason", null, "MISSED_KICKOFF"], ["daysTakenBack", null, "2027-09-01/2027-09-10"]]),
      // Given again after the correction was corrected.
      ...audit(103, GIVEN, at(4), [["reason", null, "MISSED_KICKOFF"], ["days", null, "2027-09-01/2027-09-10"]]),
    ]);
    const wait = (reason: string, days: number, from: string, to: string, by = STAFF, back: string | null = null) => ({
      run: uuid(RUN),
      reason,
      days,
      from: `2027-09-${from}`,
      to: `2027-09-${to}`,
      by: uuid(by),
      back: back ? new Date(back) : null,
    });
    expect(rows).toEqual([
      wait("LATE_REVIEW", 2, "01", "02", MENTOR),
      wait("LATE_REVIEW", 1, "05", "05", MENTOR),
      wait("MISSED_KICKOFF", 10, "01", "10", STAFF, at(3)),
      wait("MISSED_KICKOFF", 10, "01", "10"),
    ]);
  });

  it("keeps an extension used, and leaves time that is mixed with a wait to the log", async () => {
    const moved = (from: number, to: number): Change[] => [["dueAt", at(from), at(to)]];
    const rows = await convert([
      run(10, at(20), at(1)),
      ...audit(100, "project.due_date.extended", at(1), moved(11, 20), { runId: 10, actor: STUDENT }),
      // Used, with nothing in the log.
      run(11, at(20), at(2)),
      run(12, at(20)),
      ...audit(101, "project.due_date.time_added", at(3), moved(10, 15), { runId: 12 }),
      ...audit(102, GIVEN, at(4), [["reason", null, "NO_MENTOR"], ["days", null, "2027-09-03/2027-09-04"]], { runId: 12 }),
      ...audit(103, "project.due_date.time_added", at(4), moved(15, 22), { runId: 12 }),
      ...audit(104, "project.review_round.granted", at(5), [["reviewsAllowed", "2", "3"], ...moved(1, 19)], { runId: 12 }),
      ...audit(105, "project.review_round.granted", at(6), [["reviewsAllowed", "3", "4"]], { runId: 12 }),
    ]);
    expect(rows.map((r) => [r.run, r.reason, r.days])).toEqual([
      [uuid(10), "STUDENT_EXTENSION", 9],
      [uuid(11), "STUDENT_EXTENSION", 14],
      [uuid(12), "STAFF", 5],
      [uuid(12), "NO_MENTOR", 2],
      [uuid(12), "EXTRA_REVIEW", 18],
    ]);
  });
});

describe("the keys of old notices", () => {
  it("are filled for reminders about a date that stands, and for nothing else", async () => {
    const due = at(9);
    const said = formatIstDate(new Date(due));
    const since = at(1, 7);
    const page = `/learn/projects/${uuid(RUN)}`;
    const work = `/mentor/instances/${uuid(RUN)}`;
    // Half past one at night in India, on the 5th.
    const night = at(4, 20);
    expect(istDay(new Date(night))).toBe(istDay(new Date(at(5))));
    const keys = await replayMigration(
      migration,
      [
        run(RUN, due),
        `INSERT INTO "project_reviews" VALUES ('${uuid(20)}', '${uuid(RUN)}', '${due}')`,
        `INSERT INTO "organizations" VALUES ('${uuid(30)}', 'Asha College')`,
        `INSERT INTO "licenses" VALUES ('${uuid(31)}', '${uuid(30)}', 'TRIAL', '${due}')`,
        `INSERT INTO "license_seats" VALUES ('${uuid(32)}', '${uuid(31)}', '${uuid(STUDENT)}')`,
        `INSERT INTO "payment_disputes" VALUES ('${uuid(40)}', 'disp_1')`,
        ...audit(100, "project.mentor_vacancy.refund_opened", at(8), [["vacantSince", null, since]]),
        notice(200, STUDENT, "Your project is due soon", `“Search” is due on ${said}. Hand in.`, page),
        // The date it names has moved since.
        notice(201, STUDENT, "Your project is due tomorrow", "“Search” is due on 3 Sept 2027. Hand in.", page),
        notice(202, MENTOR, "A review is due tomorrow", `The student of “Search” is waiting for your review. It is due on ${said}. After`, work),
        notice(203, STUDENT, "Your free trial ends soon", `What Asha College opened for you in its free trial ends after ${said}. Projects`, "/learn/org"),
        notice(204, STAFF, "The free trial of Asha College ends tomorrow", `It ends after ${said}. Your people`, `/org/asha/licenses/${uuid(31)}`),
        notice(205, STUDENT, "You can ask for a refund", "An earlier vacancy", page, at(2)),
        notice(206, STUDENT, "You can ask for a refund", "This vacancy", page, at(8)),
        notice(207, STAFF, "Answer dispute disp_1", "Reply", "/admin/disputes", at(5)),
        // The same day in India: the newest keeps the key.
        notice(208, STAFF, "Late reviews and projects", "One", "/admin/projects", night),
        notice(209, STAFF, "Late reviews and projects", "Two", "/admin/projects", at(5)),
        notice(210, STUDENT, "You have a new mentor", "Asha", page),
      ],
      (sql) =>
        sql<{ id: string; dedupe_key: string | null }>(
          `SELECT "id", "dedupe_key" FROM "notifications" ORDER BY "id"`,
        ),
    );
    expect(keys.map((n) => n.dedupe_key)).toEqual([
      `project-due:${uuid(RUN)}:2027-09-09:soon`,
      null,
      `review-due:${uuid(RUN)}:2027-09-09:review`,
      `trial-ends-learner:${uuid(31)}:2027-09-09:soon`,
      `trial-ends-organization:${uuid(31)}:2027-09-09:tomorrow`,
      null,
      `refund-offer:${uuid(RUN)}:${since}`,
      `dispute-answer:${uuid(40)}:2027-09-05`,
      null,
      "late-work:2027-09-05",
      null,
    ]);
  });
});
