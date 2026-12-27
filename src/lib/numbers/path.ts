import "server-only";

import { unstable_cache } from "next/cache";

import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { countedPerson } from "@/lib/numbers/people";
import { periods, periodStart, type PeriodUnit } from "@/lib/numbers/periods";
import { STEP_KEYS, type StepKey } from "@/lib/numbers/words";

/**
 * The path from sign-up to the first purchase and what follows it, by the week or month in which people signed up.
 * `words.ts` says in one sentence what each number means; this is the only place that computes them.
 */

export type PathRow = {
  accounts: number;
  organization: number;
  free: number;
  steps: Record<StepKey, { people: number; seconds: number | null }>;
};

type Flat = { period: string | null; accounts: number; organization: number; free: number } & Record<StepKey, number> &
  Record<`${StepKey}Seconds`, number | null>;

const toRow = (flat: Flat | undefined): PathRow => ({
  accounts: flat?.accounts ?? 0,
  organization: flat?.organization ?? 0,
  free: flat?.free ?? 0,
  steps: Object.fromEntries(
    STEP_KEYS.map((key) => [key, { people: flat?.[key] ?? 0, seconds: flat?.[`${key}Seconds`] ?? null }]),
  ) as PathRow["steps"],
});

/** The middle of the times from the account to this moment. A cart that was filled before signing up took no time. */
const seconds = (column: string) => {
  const at = Prisma.raw(`s."${column}"`);
  return Prisma.sql`(percentile_cont(0.5) WITHIN GROUP (
    ORDER BY greatest(0, extract(epoch FROM ${at} - s."created_at"))::float8
  ) FILTER (WHERE s.way <> 'organization' AND ${at} IS NOT NULL))::float8`;
};

export async function signUpPath(unit: PeriodUnit, now = new Date()) {
  const keys = periods(unit, now);
  const rows = await db.$queryRaw<Flat[]>`
    WITH people AS (
      SELECT u."id", u."created_at",
        to_char(date_trunc(${unit}::text, u."created_at" AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM-DD') AS period,
        -- Erasing takes the confirmation away. Nobody can sign in, and so ask for it, without one.
        (u."email_verified" OR u."erased_at" IS NOT NULL) AS confirmed
      FROM "users" u
      WHERE u."created_at" >= ${periodStart(keys[0]!).toISOString()}::timestamptz
        AND u."created_at" <= ${now.toISOString()}::timestamptz
        AND ${countedPerson("anywhere")}
    ), real_orders AS (
      SELECT o."id", o."user_id", o."created_at", o."paid_at"
      FROM people p JOIN "orders" o ON o."user_id" = p."id"
      WHERE o."total_minor" > 0 AND o."status" <> 'DRAFT'
        AND NOT EXISTS (SELECT 1 FROM "payments" t WHERE t."order_id" = o."id" AND t."mode" = 'TEST')
    ), plans AS (
      SELECT s."id", s."user_id", s."created_at", min(t."captured_at") AS paid_at
      FROM people p
      JOIN "subscriptions" s ON s."user_id" = p."id"
      LEFT JOIN "payments" t ON t."subscription_id" = s."id" AND t."amount_minor" > 0
      WHERE s."mode" IS DISTINCT FROM 'TEST'
      GROUP BY s."id"
    ), bought AS (
      SELECT x."user_id", min(x."created_at") AS ordered_at, min(x."paid_at") AS paid_at
      FROM (
        SELECT "user_id", "created_at", "paid_at" FROM real_orders
        UNION ALL
        SELECT "user_id", "created_at", "paid_at" FROM plans
      ) x
      GROUP BY x."user_id"
    ), in_cart AS (
      -- Only putting something in makes a cart.
      SELECT c."user_id", min(c."created_at") AS cart_at
      FROM people p JOIN "carts" c ON c."user_id" = p."id"
      GROUP BY c."user_id"
    ), paid_courses AS (
      SELECT DISTINCT e."id", e."user_id", e."completed_at"
      FROM people p
      JOIN "enrollments" e ON e."user_id" = p."id"
      JOIN "enrollment_grants" g ON g."enrollment_id" = e."id"
      LEFT JOIN "order_items" i ON i."id" = g."order_item_id" AND i."total_minor" > 0
      LEFT JOIN real_orders o ON o."id" = i."order_id"
      LEFT JOIN plans m ON m."id" = g."subscription_id"
      WHERE o."paid_at" IS NOT NULL OR m."paid_at" IS NOT NULL
    ), paid_runs AS (
      SELECT r."id", r."user_id", r."started_at", r."completed_at"
      FROM people p
      JOIN "project_runs" r ON r."user_id" = p."id"
      LEFT JOIN "order_items" i ON i."id" = r."order_item_id" AND i."total_minor" > 0
      LEFT JOIN real_orders o ON o."id" = i."order_id"
      LEFT JOIN "subscription_credits" c ON c."id" = r."subscription_credit_id"
      LEFT JOIN plans m ON m."id" = c."subscription_id"
      WHERE o."paid_at" IS NOT NULL OR m."paid_at" IS NOT NULL
    ), learned AS (
      SELECT x."user_id", min(x.started_at) AS started_at, min(x.handed_in_at) AS handed_in_at,
        min(x.finished_at) AS finished_at
      FROM (
        SELECT c."user_id", l."created_at" AS started_at, NULL::timestamptz AS handed_in_at, NULL::timestamptz AS finished_at
        FROM paid_courses c JOIN "lesson_progress" l ON l."enrollment_id" = c."id"
        WHERE l."status" <> 'NOT_STARTED'
        UNION ALL
        SELECT c."user_id", a."started_at", NULL::timestamptz, NULL::timestamptz
        FROM paid_courses c JOIN "quiz_attempts" a ON a."enrollment_id" = c."id"
        UNION ALL
        SELECT c."user_id", s."submitted_at", s."submitted_at", NULL::timestamptz
        FROM paid_courses c JOIN "assignment_submissions" s ON s."enrollment_id" = c."id"
        UNION ALL
        SELECT c."user_id", NULL::timestamptz, NULL::timestamptz, c."completed_at" FROM paid_courses c
        UNION ALL
        SELECT r."user_id", r."started_at", NULL::timestamptz, r."completed_at" FROM paid_runs r
        UNION ALL
        SELECT r."user_id", s."submitted_at", s."submitted_at", NULL::timestamptz
        FROM paid_runs r JOIN "step_submissions" s ON s."project_run_id" = r."id"
      ) x
      GROUP BY x."user_id"
    ), steps AS (
      SELECT p.*, b.ordered_at, b.paid_at, c.cart_at, l.started_at, l.handed_in_at, l.finished_at,
        CASE
          WHEN b.paid_at IS NOT NULL THEN 'buyer'
          WHEN EXISTS (SELECT 1 FROM "license_seats" x WHERE x."user_id" = p."id" AND x."activated_at" IS NOT NULL)
            OR EXISTS (SELECT 1 FROM "program_enrollments" x WHERE x."user_id" = p."id")
            OR EXISTS (SELECT 1 FROM "pool_redemptions" x WHERE x."user_id" = p."id")
            OR EXISTS (
              SELECT 1 FROM "memberships" x JOIN "organizations" g ON g."id" = x."organization_id"
              WHERE x."user_id" = p."id" AND g."buy_status" <> 'NONE'
            ) THEN 'organization'
          WHEN EXISTS (SELECT 1 FROM "enrollments" x WHERE x."user_id" = p."id")
            OR EXISTS (SELECT 1 FROM "project_runs" x WHERE x."user_id" = p."id") THEN 'free'
          ELSE 'nothing yet'
        END AS way
      FROM people p
      LEFT JOIN bought b ON b."user_id" = p."id"
      LEFT JOIN in_cart c ON c."user_id" = p."id"
      LEFT JOIN learned l ON l."user_id" = p."id"
    )
    SELECT s.period,
      count(*)::int AS "accounts",
      count(*) FILTER (WHERE s.way = 'organization')::int AS "organization",
      count(*) FILTER (WHERE s.way = 'free')::int AS "free",
      count(*) FILTER (WHERE s.way <> 'organization')::int AS "account",
      -- Whoever got further was here too: a membership has no cart, and the cart of an erased person is gone.
      count(*) FILTER (WHERE s.way <> 'organization' AND (s.confirmed OR s.ordered_at IS NOT NULL))::int AS "confirmed",
      count(*) FILTER (WHERE s.way <> 'organization' AND (s.cart_at IS NOT NULL OR s.ordered_at IS NOT NULL))::int AS "cart",
      count(*) FILTER (WHERE s.way <> 'organization' AND s.ordered_at IS NOT NULL)::int AS "ordered",
      count(s.paid_at)::int AS "paid",
      count(s.started_at)::int AS "started",
      count(s.handed_in_at)::int AS "handedIn",
      count(s.finished_at)::int AS "finished",
      ${seconds("cart_at")} AS "cartSeconds",
      ${seconds("ordered_at")} AS "orderedSeconds",
      ${seconds("paid_at")} AS "paidSeconds",
      ${seconds("started_at")} AS "startedSeconds",
      ${seconds("handed_in_at")} AS "handedInSeconds",
      ${seconds("finished_at")} AS "finishedSeconds"
    FROM steps s
    GROUP BY GROUPING SETS ((s.period), ())`;

  const byPeriod = new Map(rows.map((row) => [row.period, row]));
  return {
    /** Everyone together. The middle time of all is not the middle of the months. */
    all: toRow(byPeriod.get(null)),
    byPeriod: keys.map((firstDay) => ({ firstDay, ...toRow(byPeriod.get(firstDay)) })),
  };
}

/** Ten minutes old at most. Nobody decides anything by the minute, and the query reads a year. */
export const CACHE_SECONDS = 600;

export const cachedSignUpPath = unstable_cache((unit: PeriodUnit) => signUpPath(unit), ["numbers-path"], {
  revalidate: CACHE_SECONDS,
});
