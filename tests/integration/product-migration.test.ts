import { expect, it } from "vitest";

import { replayMigration } from "./support/replay-migration";

/** Replays the conversion of 20270105000000_products over rows of the old shape. */

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ORG, OWNER, CATEGORY, PICTURE] = [uuid(1), uuid(2), uuid(3), uuid(4)];
const [COURSE, COHORT, PROJECT, VERSION, PLAN, OLD_PLAN] = [uuid(10), uuid(11), uuid(12), uuid(13), uuid(14), uuid(15)];
const [COURSE_PRICE, SEAT_PRICE] = [uuid(20), uuid(21)];

/** What courses and projects had in common. */
const SHARED = `"id" uuid PRIMARY KEY, "organization_id" uuid NOT NULL, "created_by_id" uuid, "title" text NOT NULL,
  "slug" text NOT NULL, "status" "PublishStatus" NOT NULL, "visibility" "CatalogVisibility" NOT NULL, "category_id" uuid,
  "tags" text[] DEFAULT '{}', "thumbnail_asset_id" uuid, "published_at" timestamptz(3),
  "created_at" timestamptz(3) NOT NULL, "updated_at" timestamptz(3) NOT NULL`;
/** One of the three tables that named a course, a cohort, a project or a plan. */
const sellable = (table: string, more = "") => [
  `CREATE TABLE "${table}" (
     "id" uuid PRIMARY KEY, "item_type" "CommerceItemType" NOT NULL, "course_id" uuid, "project_id" uuid, "plan_id" uuid,
     "cohort_id" uuid CONSTRAINT "${table}_cohort_id_fkey" REFERENCES "cohorts"${more},
     CONSTRAINT "${table}_target_matches_item_type" CHECK (num_nonnulls("course_id", "cohort_id", "project_id", "plan_id") = 1))`,
  `CREATE INDEX "${table}_cohort_id_idx" ON "${table}" ("cohort_id")`,
];
const inProgramme = (table: string) =>
  `CREATE TABLE "${table}" ("id" uuid PRIMARY KEY, "item_type" "ProgramItemType" NOT NULL, "course_id" uuid, "project_id" uuid)`;

/** The tables as they were, with the columns, keys and rules that the conversion reads or removes. */
const BEFORE = [
  `CREATE SCHEMA "products_before"`,
  `SET LOCAL search_path = "products_before"`,
  `CREATE TYPE "PublishStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'PUBLISHED', 'ARCHIVED')`,
  `CREATE TYPE "CatalogVisibility" AS ENUM ('MARKETPLACE', 'STUDIO_PAGE_ONLY', 'PRIVATE')`,
  `CREATE TYPE "CommerceItemType" AS ENUM ('COURSE', 'COHORT_SEAT', 'PROJECT', 'PLAN')`,
  `CREATE TYPE "ProgramItemType" AS ENUM ('COURSE', 'PROJECT')`,
  `CREATE TYPE "CouponScopeKind" AS ENUM ('ITEM_TYPE', 'COURSE', 'PROJECT', 'PLAN', 'ORGANIZATION')`,
  `CREATE FUNCTION nothing() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$`,
  `CREATE TABLE "courses" (${SHARED}, "subtitle" text)`,
  `CREATE TABLE "projects" (${SHARED}, "summary" text NOT NULL, "published_version_id" uuid)`,
  `CREATE TRIGGER "courses_record_price_periods" AFTER UPDATE OF "status", "visibility" ON "courses"
     FOR EACH ROW EXECUTE FUNCTION nothing()`,
  `CREATE TRIGGER "projects_record_price_periods" AFTER UPDATE OF "status", "visibility" ON "projects"
     FOR EACH ROW EXECUTE FUNCTION nothing()`,
  `CREATE TRIGGER "projects_version_approved" BEFORE INSERT OR UPDATE OF "published_version_id" ON "projects"
     FOR EACH ROW EXECUTE FUNCTION nothing()`,
  `CREATE TABLE "subscription_plans" (
     "id" uuid PRIMARY KEY, "code" text NOT NULL, "name" text NOT NULL, "active" boolean NOT NULL,
     "created_at" timestamptz(3) NOT NULL, "updated_at" timestamptz(3) NOT NULL)`,
  `CREATE TABLE "cohorts" ("id" uuid PRIMARY KEY, "course_id" uuid NOT NULL REFERENCES "courses")`,
  ...sellable("prices"),
  ...sellable("cart_items"),
  ...sellable("order_items", `, "price_id" uuid CONSTRAINT "order_items_price_id_fkey" REFERENCES "prices"`),
  inProgramme("program_items"),
  inProgramme("pool_redemptions"),
  `CREATE TABLE "coupon_scope_items" (
     "id" uuid PRIMARY KEY, "kind" "CouponScopeKind" NOT NULL, "item_type" "CommerceItemType", "course_id" uuid,
     "project_id" uuid, "plan_id" uuid, "organization_id" uuid,
     CONSTRAINT "coupon_scope_items_target_matches_kind" CHECK (("kind" = 'COURSE') = ("course_id" IS NOT NULL)))`,
];

const [MADE, CHANGED, PUBLISHED] = ["2026-12-01", "2026-12-20", "2026-12-10"];
/** The three tables get the same four lines: a course, a seat in its cohort, a project and a plan. */
const lines = (table: string, first: number) =>
  `INSERT INTO "${table}" ("id", "item_type", "course_id", "cohort_id", "project_id", "plan_id") VALUES
     ('${uuid(first)}', 'COURSE', '${COURSE}', NULL, NULL, NULL), ('${uuid(first + 1)}', 'COHORT_SEAT', NULL, '${COHORT}', NULL, NULL),
     ('${uuid(first + 2)}', 'PROJECT', NULL, NULL, '${PROJECT}', NULL), ('${uuid(first + 3)}', 'PLAN', NULL, NULL, NULL, '${PLAN}')`;
const ROWS = [
  `INSERT INTO "courses" VALUES ('${COURSE}', '${ORG}', '${OWNER}', 'Databases', 'databases', 'PUBLISHED', 'STUDIO_PAGE_ONLY',
     '${CATEGORY}', '{sql,postgres}', '${PICTURE}', '${PUBLISHED}', '${MADE}', '${CHANGED}', 'In practice')`,
  // The same address as the course: they are on different pages.
  `INSERT INTO "projects" VALUES ('${PROJECT}', '${ORG}', NULL, 'A database', 'databases', 'DRAFT', 'MARKETPLACE',
     NULL, '{}', NULL, NULL, '${MADE}', '${CHANGED}', 'Build one', '${VERSION}')`,
  `INSERT INTO "subscription_plans" VALUES ('${PLAN}', 'LEARN', 'Learn', true, '${MADE}', '${CHANGED}'),
     ('${OLD_PLAN}', 'OLD', 'Old', false, '${MADE}', '${CHANGED}')`,
  `INSERT INTO "cohorts" VALUES ('${COHORT}', '${COURSE}')`,
  lines("prices", 20),
  lines("cart_items", 30),
  lines("order_items", 40),
  `UPDATE "order_items" SET "price_id" = '${COURSE_PRICE}' WHERE "item_type" = 'COURSE'`,
  `UPDATE "order_items" SET "price_id" = '${SEAT_PRICE}' WHERE "item_type" = 'COHORT_SEAT'`,
  ...["program_items", "pool_redemptions"].map(
    (table, i) => `INSERT INTO "${table}" VALUES ('${uuid(50 + i * 10)}', 'COURSE', '${COURSE}', NULL),
      ('${uuid(51 + i * 10)}', 'PROJECT', NULL, '${PROJECT}')`,
  ),
  `INSERT INTO "coupon_scope_items" VALUES ('${uuid(70)}', 'ITEM_TYPE', 'COHORT_SEAT', NULL, NULL, NULL, NULL),
     ('${uuid(71)}', 'COURSE', NULL, '${COURSE}', NULL, NULL, NULL), ('${uuid(72)}', 'PROJECT', NULL, NULL, '${PROJECT}', NULL, NULL),
     ('${uuid(73)}', 'PLAN', NULL, NULL, NULL, '${PLAN}', NULL), ('${uuid(74)}', 'ORGANIZATION', NULL, NULL, NULL, NULL, '${ORG}')`,
];

type Line = { productType: string; productId: string; cohortId: string | null };

it("every course, project and plan becomes a product, and everything that named one names it", async () => {
  const after = await replayMigration(
    { folder: "20270105000000_products", until: "-- ─── Part 3: keys and indexes", before: BEFORE },
    ROWS,
    async (sql) => {
      const line = `"product_type"::text AS "productType", "product_id" AS "productId"`;
      const sold = (table: string) =>
        sql<Line>(`SELECT ${line}, "cohort_id" AS "cohortId" FROM "${table}" ORDER BY "id"`);
      const chosen = (table: string) => sql(`SELECT ${line} FROM "${table}" ORDER BY "id"`);
      return {
        products: await sql(
          `SELECT "id", "type"::text, "organization_id" AS seller, "created_by_id" AS by, "title", "slug", "summary",
                  "status"::text, "visibility"::text, "category_id" AS category, "tags", "thumbnail_asset_id" AS picture,
                  "published_version_id" AS version, to_char("published_at", 'YYYY-MM-DD') AS published,
                  to_char("created_at", 'YYYY-MM-DD') AS made, to_char("updated_at", 'YYYY-MM-DD') AS changed
             FROM "products" ORDER BY "id"`,
        ),
        prices: await sold("prices"),
        carts: await sold("cart_items"),
        orders: await sold("order_items"),
        pricesOfOrders: await sql(`SELECT "price_id" AS id FROM "order_items" ORDER BY "id"`),
        programmes: await chosen("program_items"),
        pools: await chosen("pool_redemptions"),
        scopes: await sql(
          `SELECT "kind"::text, "item_type"::text AS "itemType", "product_id" AS "productId", "organization_id" AS "studio"
             FROM "coupon_scope_items" ORDER BY "id"`,
        ),
        left: await sql(
          `SELECT table_name || '.' || column_name AS name FROM information_schema.columns
            WHERE table_schema = 'products_before' AND (
              (table_name IN ('courses', 'projects') AND column_name IN ('title', 'slug', 'status', 'visibility', 'subtitle', 'summary'))
              OR (table_name NOT IN ('products', 'cohorts') AND column_name IN ('course_id', 'project_id', 'plan_id')))`,
        ),
      };
    },
  );

  const plan = { type: "PLAN", seller: null, by: null, summary: null, visibility: "MARKETPLACE", category: null, tags: [], picture: null, version: null, published: null };
  const days = { made: MADE, changed: CHANGED };
  expect(after.products).toEqual([
    {
      id: COURSE, type: "COURSE", seller: ORG, by: OWNER, title: "Databases", slug: "databases", summary: "In practice",
      status: "PUBLISHED", visibility: "STUDIO_PAGE_ONLY", category: CATEGORY, tags: ["sql", "postgres"], picture: PICTURE,
      version: null, published: PUBLISHED, ...days,
    },
    {
      id: PROJECT, type: "PROJECT", seller: ORG, by: null, title: "A database", slug: "databases", summary: "Build one",
      status: "DRAFT", visibility: "MARKETPLACE", category: null, tags: [], picture: null,
      version: VERSION, published: null, ...days,
    },
    { ...plan, id: PLAN, title: "Learn", slug: "LEARN", status: "PUBLISHED", ...days },
    { ...plan, id: OLD_PLAN, title: "Old", slug: "OLD", status: "ARCHIVED", ...days },
  ]);

  const course = { productType: "COURSE", productId: COURSE };
  const project = { productType: "PROJECT", productId: PROJECT };
  const each = [
    { ...course, cohortId: null },
    { ...course, cohortId: COHORT },
    { ...project, cohortId: null },
    { productType: "PLAN", productId: PLAN, cohortId: null },
  ];
  expect(after.prices).toEqual(each);
  expect(after.carts).toEqual(each);
  expect(after.orders).toEqual(each);
  expect(after.pricesOfOrders).toEqual([COURSE_PRICE, SEAT_PRICE, null, null].map((id) => ({ id })));
  expect(after.programmes).toEqual([course, project]);
  expect(after.pools).toEqual([course, project]);
  const scope = { itemType: null, productId: null, studio: null };
  expect(after.scopes).toEqual([
    { ...scope, kind: "ITEM_TYPE", itemType: "COHORT_SEAT" },
    ...[COURSE, PROJECT, PLAN].map((productId) => ({ ...scope, kind: "PRODUCT", productId })),
    { ...scope, kind: "ORGANIZATION", studio: ORG },
  ]);
  expect(after.left).toEqual([]);
});
