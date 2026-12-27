import "server-only";

import { db } from "@/lib/db";
import { countedPerson } from "@/lib/numbers/people";
import { LEAST_PEOPLE, shown, shownBar, type Shown, type ShownBar } from "@/lib/numbers/threshold";

/**
 * How a studio's course or project goes, without names. Every number leaves this file through `shown`, so what the pages
 * get can't tell about one person. The people of colleges and companies are in the totals, and nothing here says how many
 * they are. Whoever ever joined counts, also when they left or got their money back: leaving is a way to stop.
 *
 * Both functions take the studio from the guard, and read nothing of a course or project that is not that studio's.
 */

export type Results = { id: string; title: string; people: Shown; bars: ShownBar[] };

const FIFTHS = ["0 to 19%", "20 to 39%", "40 to 59%", "60 to 79%", "80 to 100%"];
type Fifth = { id: string; title: string; fifth: number | null; people: number };

/** Rows of (item, fifth, people) as one picture for each item. An item that nobody has a result in has a row without a fifth. */
function resultsOf(rows: Fifth[]): Results[] {
  return [...Map.groupBy(rows, (row) => row.id).values()].map((own) => {
    const people = shown(own.reduce((sum, row) => sum + (row.fifth === null ? 0 : row.people), 0));
    return {
      id: own[0]!.id,
      title: own[0]!.title,
      people,
      bars: FIFTHS.map((label, i) => shownBar(label, own.find((row) => row.fifth === i)?.people ?? 0, people)),
    };
  });
}

export type CourseNumbers = {
  joined: Shown;
  progress: ShownBar[];
  lessons: ShownBar[];
  quizzes: Results[];
  homework: Results[];
};

/** Null when fewer than five people have joined. */
export async function courseNumbers(organizationId: string, courseId: string): Promise<CourseNumbers | null> {
  const counted = countedPerson({ organizationId });
  const [totals] = await db.$queryRaw<
    Array<{ joined: number; none: number; some: number; most: number; finished: number }>
  >`
    WITH students AS (
      -- One person can have the course on their own pace and in a cohort.
      SELECT bool_or(e."completed_at" IS NOT NULL) AS finished, max(e."progress_bps") AS progress
      FROM "enrollments" e JOIN "users" u ON u."id" = e."user_id"
      WHERE e."seller_organization_id" = ${organizationId}::uuid AND e."course_id" = ${courseId}::uuid AND ${counted}
      GROUP BY e."user_id"
    )
    SELECT count(*)::int AS "joined",
      count(*) FILTER (WHERE NOT finished AND progress = 0)::int AS "none",
      count(*) FILTER (WHERE NOT finished AND progress > 0 AND progress < 5000)::int AS "some",
      count(*) FILTER (WHERE NOT finished AND progress >= 5000)::int AS "most",
      count(*) FILTER (WHERE finished)::int AS "finished"
    FROM students`;
  if (!totals || totals.joined < LEAST_PEOPLE) return null;

  const [lessons, quizzes, homework] = await Promise.all([
    db.$queryRaw<Array<{ title: string; people: number }>>`
      WITH ordered AS (
        SELECT l."id", l."title",
          row_number() OVER (ORDER BY s."position", s."id", l."position", l."id") AS place
        FROM "lessons" l JOIN "course_sections" s ON s."id" = l."section_id"
        WHERE l."organization_id" = ${organizationId}::uuid AND l."course_id" = ${courseId}::uuid
          AND l."archived_at" IS NULL AND s."archived_at" IS NULL
      ), furthest AS (
        SELECT max(o.place) AS place
        FROM "enrollments" e
        JOIN "users" u ON u."id" = e."user_id"
        JOIN "lesson_progress" p ON p."enrollment_id" = e."id" AND p."status" = 'COMPLETED'
        JOIN ordered o ON o."id" = p."lesson_id"
        WHERE e."seller_organization_id" = ${organizationId}::uuid AND e."course_id" = ${courseId}::uuid AND ${counted}
        GROUP BY e."user_id"
      )
      SELECT o."title", (SELECT count(*) FROM furthest f WHERE f.place >= o.place)::int AS "people"
      FROM ordered o ORDER BY o.place`,
    db.$queryRaw<Fifth[]>`
      WITH best AS (
        SELECT a."quiz_id", max(a."score_points"::numeric / a."max_points") AS share
        FROM "quiz_attempts" a
        JOIN "quizzes" q ON q."id" = a."quiz_id"
        JOIN "lessons" l ON l."id" = q."lesson_id"
        JOIN "users" u ON u."id" = a."user_id"
        WHERE l."organization_id" = ${organizationId}::uuid AND l."course_id" = ${courseId}::uuid
          AND a."submitted_at" IS NOT NULL AND a."score_points" IS NOT NULL AND a."max_points" > 0 AND ${counted}
        GROUP BY a."quiz_id", a."user_id"
      ), counts AS (
        SELECT "quiz_id", greatest(0, least(4, floor(share * 5)))::int AS fifth, count(*)::int AS people
        FROM best GROUP BY 1, 2
      )
      SELECT q."id", l."title", c.fifth, coalesce(c.people, 0)::int AS "people"
      FROM "quizzes" q
      JOIN "lessons" l ON l."id" = q."lesson_id"
      JOIN "course_sections" s ON s."id" = l."section_id"
      LEFT JOIN counts c ON c."quiz_id" = q."id"
      WHERE l."organization_id" = ${organizationId}::uuid AND l."course_id" = ${courseId}::uuid
        AND l."archived_at" IS NULL AND s."archived_at" IS NULL
      ORDER BY s."position", s."id", l."position", l."id", c.fifth`,
    db.$queryRaw<Fifth[]>`
      WITH newest AS (
        -- The newest one with marks: a second try replaces the first, and one that waits for marking replaces nothing yet.
        SELECT DISTINCT ON (h."assignment_id", h."user_id") h."assignment_id",
          h."score_points"::numeric / a."max_points" AS share
        FROM "assignment_submissions" h
        JOIN "course_assignments" a ON a."id" = h."assignment_id"
        JOIN "lessons" l ON l."id" = a."lesson_id"
        JOIN "users" u ON u."id" = h."user_id"
        WHERE l."organization_id" = ${organizationId}::uuid AND l."course_id" = ${courseId}::uuid
          AND h."graded_at" IS NOT NULL AND h."score_points" IS NOT NULL AND a."max_points" > 0 AND ${counted}
        ORDER BY h."assignment_id", h."user_id", h."attempt_no" DESC
      ), counts AS (
        SELECT "assignment_id", greatest(0, least(4, floor(share * 5)))::int AS fifth, count(*)::int AS people
        FROM newest GROUP BY 1, 2
      )
      SELECT a."id", l."title", c.fifth, coalesce(c.people, 0)::int AS "people"
      FROM "course_assignments" a
      JOIN "lessons" l ON l."id" = a."lesson_id"
      JOIN "course_sections" s ON s."id" = l."section_id"
      LEFT JOIN counts c ON c."assignment_id" = a."id"
      WHERE l."organization_id" = ${organizationId}::uuid AND l."course_id" = ${courseId}::uuid
        AND l."archived_at" IS NULL AND s."archived_at" IS NULL
      ORDER BY s."position", s."id", l."position", l."id", c.fifth`,
  ]);

  const joined = shown(totals.joined);
  return {
    joined,
    progress: [
      shownBar("No lesson finished yet", totals.none, joined),
      shownBar("Less than half", totals.some, joined),
      shownBar("Half or more", totals.most, joined),
      shownBar("Finished the course", totals.finished, joined),
    ],
    lessons: lessons.map((l) => shownBar(l.title, l.people, joined)),
    quizzes: resultsOf(quizzes),
    homework: resultsOf(homework),
  };
}

export type ProjectNumbers = {
  joined: Shown;
  standing: ShownBar[];
  /** Of the version on sale, or the last one that was: an older version can have other steps. */
  steps: { people: Shown; bars: ShownBar[] } | null;
  results: Omit<Results, "id" | "title">;
};

/** Null when fewer than five people have joined. Of someone who did it more than once, the newest time counts. */
export async function projectNumbers(organizationId: string, projectId: string): Promise<ProjectNumbers | null> {
  const counted = countedPerson({ organizationId });
  const [totals] = await db.$queryRaw<
    Array<{
      joined: number;
      waiting: number;
      working: number;
      stopped: number;
      passed: number;
      failed: number;
      onVersion: number;
      fifths: number[];
    }>
  >`
    WITH runs AS (
      SELECT DISTINCT ON (r."user_id") r."status", r."project_version_id", r."final_score_bps" AS score
      FROM "project_runs" r JOIN "users" u ON u."id" = r."user_id"
      WHERE r."seller_organization_id" = ${organizationId}::uuid AND r."project_id" = ${projectId}::uuid AND ${counted}
      ORDER BY r."user_id", r."created_at" DESC, r."id" DESC
    )
    SELECT count(*)::int AS "joined",
      count(*) FILTER (WHERE "status" = 'PENDING_KICKOFF')::int AS "waiting",
      count(*) FILTER (WHERE "status" IN ('IN_PROGRESS', 'IN_REVIEW', 'CHANGES_REQUESTED', 'DEFENSE_PENDING'))::int AS "working",
      count(*) FILTER (WHERE "status" IN ('WITHDRAWN', 'REFUNDED'))::int AS "stopped",
      count(*) FILTER (WHERE "status" = 'PASSED')::int AS "passed",
      count(*) FILTER (WHERE "status" = 'FAILED')::int AS "failed",
      count(*) FILTER (WHERE "project_version_id" = (SELECT "published_version_id" FROM "products" WHERE "id" = ${projectId}::uuid))::int
        AS "onVersion",
      ARRAY[
        count(*) FILTER (WHERE score < 2000)::int,
        count(*) FILTER (WHERE score >= 2000 AND score < 4000)::int,
        count(*) FILTER (WHERE score >= 4000 AND score < 6000)::int,
        count(*) FILTER (WHERE score >= 6000 AND score < 8000)::int,
        count(*) FILTER (WHERE score >= 8000)::int
      ] AS "fifths"
    FROM runs`;
  if (!totals || totals.joined < LEAST_PEOPLE) return null;

  const steps = await db.$queryRaw<Array<{ title: string; people: number }>>`
    WITH ordered AS (
      SELECT s."id", s."title", s."project_version_id", row_number() OVER (ORDER BY s."position", s."id") AS place
      FROM "project_steps" s
      JOIN "products" p ON p."published_version_id" = s."project_version_id"
      WHERE p."id" = ${projectId}::uuid AND p."organization_id" = ${organizationId}::uuid
    ), runs AS (
      SELECT DISTINCT ON (r."user_id") r."id"
      FROM "project_runs" r JOIN "users" u ON u."id" = r."user_id"
      WHERE r."seller_organization_id" = ${organizationId}::uuid AND r."project_id" = ${projectId}::uuid AND ${counted}
      ORDER BY r."user_id", r."created_at" DESC, r."id" DESC
    ), furthest AS (
      SELECT max(o.place) AS place
      FROM runs r
      JOIN "step_submissions" h ON h."project_run_id" = r."id"
      JOIN ordered o ON o."id" = h."project_step_id"
      GROUP BY r."id"
    )
    SELECT o."title", (SELECT count(*) FROM furthest f WHERE f.place >= o.place)::int AS "people"
    FROM ordered o ORDER BY o.place`;

  const joined = shown(totals.joined);
  const onVersion = shown(totals.onVersion);
  const marked = shown(totals.passed + totals.failed);
  return {
    joined,
    standing: [
      shownBar("Before the first call", totals.waiting, joined),
      shownBar("Working on it", totals.working, joined),
      shownBar("Stopped or got their money back", totals.stopped, joined),
      shownBar("Finished and passed", totals.passed, joined),
      shownBar("Finished and did not pass", totals.failed, joined),
    ],
    steps:
      totals.onVersion < LEAST_PEOPLE
        ? null
        : { people: onVersion, bars: steps.map((s) => shownBar(s.title, s.people, onVersion)) },
    results: { people: marked, bars: FIFTHS.map((label, i) => shownBar(label, totals.fifths[i]!, marked)) },
  };
}
