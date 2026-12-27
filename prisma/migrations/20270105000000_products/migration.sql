-- One table for what is sold and listed (ADR 0030). A course, a project and a plan each get a row in `products` with
-- the same id. A cohort is a variant of its course.
--
-- Parts 1 and 2 are replayed over rows of the old shape by tests/integration/product-migration.test.ts.

-- ─── Part 1: the table ───────────────────────────────────────────────────────────────────────────

CREATE TYPE "ProductType" AS ENUM ('COURSE', 'PROJECT', 'PLAN');

CREATE TABLE "products" (
    "id" UUID NOT NULL,
    "type" "ProductType" NOT NULL,
    "organization_id" UUID,
    "created_by_id" UUID,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "summary" TEXT,
    "status" "PublishStatus" NOT NULL DEFAULT 'DRAFT',
    "visibility" "CatalogVisibility" NOT NULL DEFAULT 'MARKETPLACE',
    "category_id" UUID,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "thumbnail_asset_id" UUID,
    "published_version_id" UUID,
    "published_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "courses" ADD COLUMN     "product_type" "ProductType" NOT NULL DEFAULT 'COURSE';
ALTER TABLE "projects" ADD COLUMN     "product_type" "ProductType" NOT NULL DEFAULT 'PROJECT';
ALTER TABLE "subscription_plans" ADD COLUMN     "product_type" "ProductType" NOT NULL DEFAULT 'PLAN';

ALTER TABLE "prices" ADD COLUMN     "product_id" UUID,
ADD COLUMN     "product_type" "ProductType";
ALTER TABLE "cart_items" ADD COLUMN     "product_id" UUID,
ADD COLUMN     "product_type" "ProductType";
ALTER TABLE "order_items" ADD COLUMN     "product_id" UUID,
ADD COLUMN     "product_type" "ProductType";
ALTER TABLE "program_items" ADD COLUMN     "product_id" UUID,
ADD COLUMN     "product_type" "ProductType";
ALTER TABLE "pool_redemptions" ADD COLUMN     "product_id" UUID,
ADD COLUMN     "product_type" "ProductType";
ALTER TABLE "coupon_scope_items" ADD COLUMN     "product_id" UUID;

-- ─── Part 2: filling it ──────────────────────────────────────────────────────────────────────────

INSERT INTO "products" ("id", "type", "organization_id", "created_by_id", "title", "slug", "summary", "status",
  "visibility", "category_id", "tags", "thumbnail_asset_id", "published_at", "created_at", "updated_at")
SELECT "id", 'COURSE', "organization_id", "created_by_id", "title", "slug", "subtitle", "status",
  "visibility", "category_id", "tags", "thumbnail_asset_id", "published_at", "created_at", "updated_at"
  FROM "courses";

INSERT INTO "products" ("id", "type", "organization_id", "created_by_id", "title", "slug", "summary", "status",
  "visibility", "category_id", "tags", "thumbnail_asset_id", "published_version_id", "published_at", "created_at",
  "updated_at")
SELECT "id", 'PROJECT', "organization_id", "created_by_id", "title", "slug", "summary", "status",
  "visibility", "category_id", "tags", "thumbnail_asset_id", "published_version_id", "published_at", "created_at",
  "updated_at"
  FROM "projects";

INSERT INTO "products" ("id", "type", "title", "slug", "status", "created_at", "updated_at")
SELECT "id", 'PLAN', "name", "code", CASE WHEN "active" THEN 'PUBLISHED' ELSE 'ARCHIVED' END::"PublishStatus",
  "created_at", "updated_at"
  FROM "subscription_plans";

-- What was for a cohort is now for its course, with that cohort named beside it.
UPDATE "prices" p SET
  "product_id" = coalesce(p."course_id", p."project_id", p."plan_id",
    (SELECT c."course_id" FROM "cohorts" c WHERE c."id" = p."cohort_id")),
  "product_type" = (CASE WHEN p."item_type" = 'COHORT_SEAT' THEN 'COURSE' ELSE p."item_type"::text END)::"ProductType";
UPDATE "cart_items" p SET
  "product_id" = coalesce(p."course_id", p."project_id", p."plan_id",
    (SELECT c."course_id" FROM "cohorts" c WHERE c."id" = p."cohort_id")),
  "product_type" = (CASE WHEN p."item_type" = 'COHORT_SEAT' THEN 'COURSE' ELSE p."item_type"::text END)::"ProductType";
UPDATE "order_items" p SET
  "product_id" = coalesce(p."course_id", p."project_id", p."plan_id",
    (SELECT c."course_id" FROM "cohorts" c WHERE c."id" = p."cohort_id")),
  "product_type" = (CASE WHEN p."item_type" = 'COHORT_SEAT' THEN 'COURSE' ELSE p."item_type"::text END)::"ProductType";
UPDATE "program_items" SET "product_id" = coalesce("course_id", "project_id"), "product_type" = "item_type"::text::"ProductType";
UPDATE "pool_redemptions" SET "product_id" = coalesce("course_id", "project_id"), "product_type" = "item_type"::text::"ProductType";
UPDATE "coupon_scope_items" SET "product_id" = coalesce("course_id", "project_id", "plan_id");

-- Dropping a column drops the keys, indexes and checks that name it.
ALTER TABLE "prices" ALTER COLUMN "product_id" SET NOT NULL,
ALTER COLUMN "product_type" SET NOT NULL,
DROP COLUMN "item_type",
DROP COLUMN "course_id",
DROP COLUMN "project_id",
DROP COLUMN "plan_id",
DROP CONSTRAINT "prices_cohort_id_fkey";
DROP INDEX "prices_cohort_id_idx";
ALTER TABLE "cart_items" ALTER COLUMN "product_id" SET NOT NULL,
ALTER COLUMN "product_type" SET NOT NULL,
DROP COLUMN "item_type",
DROP COLUMN "course_id",
DROP COLUMN "project_id",
DROP COLUMN "plan_id",
DROP CONSTRAINT "cart_items_cohort_id_fkey";
DROP INDEX "cart_items_cohort_id_idx";
ALTER TABLE "order_items" ALTER COLUMN "product_id" SET NOT NULL,
ALTER COLUMN "product_type" SET NOT NULL,
DROP COLUMN "item_type",
DROP COLUMN "course_id",
DROP COLUMN "project_id",
DROP COLUMN "plan_id",
DROP CONSTRAINT "order_items_price_id_fkey",
DROP CONSTRAINT "order_items_cohort_id_fkey";
DROP INDEX "order_items_cohort_id_idx";
ALTER TABLE "program_items" ALTER COLUMN "product_id" SET NOT NULL,
ALTER COLUMN "product_type" SET NOT NULL,
DROP COLUMN "item_type",
DROP COLUMN "course_id",
DROP COLUMN "project_id";
ALTER TABLE "pool_redemptions" ALTER COLUMN "product_id" SET NOT NULL,
ALTER COLUMN "product_type" SET NOT NULL,
DROP COLUMN "item_type",
DROP COLUMN "course_id",
DROP COLUMN "project_id";
DROP TYPE "ProgramItemType";
ALTER TABLE "coupon_scope_items" DROP CONSTRAINT "coupon_scope_items_target_matches_kind",
DROP COLUMN "course_id",
DROP COLUMN "project_id",
DROP COLUMN "plan_id";
ALTER TYPE "CouponScopeKind" RENAME TO "CouponScopeKind_old";
CREATE TYPE "CouponScopeKind" AS ENUM ('ITEM_TYPE', 'PRODUCT', 'ORGANIZATION');
ALTER TABLE "coupon_scope_items" ALTER COLUMN "kind" TYPE "CouponScopeKind"
  USING ((CASE WHEN "product_id" IS NULL THEN "kind"::text ELSE 'PRODUCT' END)::"CouponScopeKind");
DROP TYPE "CouponScopeKind_old";

-- ─── Part 3: keys and indexes ────────────────────────────────────────────────────────────────────

CREATE INDEX "products_type_status_visibility_idx" ON "products"("type", "status", "visibility");
CREATE INDEX "products_category_id_idx" ON "products"("category_id");
CREATE INDEX "products_organization_id_thumbnail_asset_id_idx" ON "products"("organization_id", "thumbnail_asset_id");
-- A plan has no seller, and two plans still can't share a code.
CREATE UNIQUE INDEX "products_organization_id_type_slug_key" ON "products"("organization_id", "type", "slug") NULLS NOT DISTINCT;
CREATE UNIQUE INDEX "products_organization_id_id_type_key" ON "products"("organization_id", "id", "type");
CREATE UNIQUE INDEX "products_id_type_key" ON "products"("id", "type");
CREATE UNIQUE INDEX "courses_organization_id_id_product_type_key" ON "courses"("organization_id", "id", "product_type");
CREATE UNIQUE INDEX "projects_organization_id_id_product_type_key" ON "projects"("organization_id", "id", "product_type");
CREATE UNIQUE INDEX "subscription_plans_id_product_type_key" ON "subscription_plans"("id", "product_type");

ALTER TABLE "products" ADD CONSTRAINT "products_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "products" ADD CONSTRAINT "products_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "products" ADD CONSTRAINT "products_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "products" ADD CONSTRAINT "products_organization_id_thumbnail_asset_id_fkey" FOREIGN KEY ("organization_id", "thumbnail_asset_id") REFERENCES "media_assets"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "products" ADD CONSTRAINT "products_id_published_version_id_fkey" FOREIGN KEY ("id", "published_version_id") REFERENCES "project_versions"("project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "courses" ADD CONSTRAINT "courses_organization_id_id_product_type_fkey" FOREIGN KEY ("organization_id", "id", "product_type") REFERENCES "products"("organization_id", "id", "type") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "projects" ADD CONSTRAINT "projects_organization_id_id_product_type_fkey" FOREIGN KEY ("organization_id", "id", "product_type") REFERENCES "products"("organization_id", "id", "type") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "subscription_plans" ADD CONSTRAINT "subscription_plans_id_product_type_fkey" FOREIGN KEY ("id", "product_type") REFERENCES "products"("id", "type") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A price names its product and, for a seat, one of that product's cohorts.
CREATE INDEX "prices_product_id_cohort_id_idx" ON "prices"("product_id", "cohort_id");
CREATE UNIQUE INDEX "prices_one_active_key"
  ON "prices"("product_id", "cohort_id", "currency", "region", "interval", "mentor_level") NULLS NOT DISTINCT WHERE "active";
ALTER TABLE "prices" ADD CONSTRAINT "prices_product_id_product_type_fkey" FOREIGN KEY ("product_id", "product_type") REFERENCES "products"("id", "type") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "prices" ADD CONSTRAINT "prices_product_id_cohort_id_fkey" FOREIGN KEY ("product_id", "cohort_id") REFERENCES "cohorts"("course_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "prices" ADD CONSTRAINT "prices_cohort_only_on_course" CHECK ("cohort_id" IS NULL OR "product_type" = 'COURSE');

-- The same for what is in a cart and what was sold.
CREATE INDEX "cart_items_product_id_cohort_id_idx" ON "cart_items"("product_id", "cohort_id");
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_product_id_product_type_fkey" FOREIGN KEY ("product_id", "product_type") REFERENCES "products"("id", "type") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_product_id_cohort_id_fkey" FOREIGN KEY ("product_id", "cohort_id") REFERENCES "cohorts"("course_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_cohort_only_on_course" CHECK ("cohort_id" IS NULL OR "product_type" = 'COURSE');

-- An order line also proves that its seller sells the product, and that its price and its version are the product's.
CREATE UNIQUE INDEX "prices_product_id_id_key" ON "prices"("product_id", "id");
CREATE INDEX "order_items_product_id_cohort_id_idx" ON "order_items"("product_id", "cohort_id");
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_product_id_product_type_fkey" FOREIGN KEY ("product_id", "product_type") REFERENCES "products"("id", "type") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_product_id_cohort_id_fkey" FOREIGN KEY ("product_id", "cohort_id") REFERENCES "cohorts"("course_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_seller_organization_id_product_id_product_type_fkey" FOREIGN KEY ("seller_organization_id", "product_id", "product_type") REFERENCES "products"("organization_id", "id", "type") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_product_id_price_id_fkey" FOREIGN KEY ("product_id", "price_id") REFERENCES "prices"("product_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_product_id_project_version_id_fkey" FOREIGN KEY ("product_id", "project_version_id") REFERENCES "project_versions"("project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_cohort_only_on_course" CHECK ("cohort_id" IS NULL OR "product_type" = 'COURSE');
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_version_matches_type" CHECK (("product_type" = 'PROJECT') = ("project_version_id" IS NOT NULL));
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_seller_matches_type" CHECK (("product_type" = 'PLAN') = ("seller_organization_id" IS NULL));

-- What a programme holds, what credit paid for and what a coupon is limited to.
CREATE INDEX "program_items_product_id_idx" ON "program_items"("product_id");
CREATE INDEX "pool_redemptions_product_id_idx" ON "pool_redemptions"("product_id");
CREATE INDEX "coupon_scope_items_product_id_idx" ON "coupon_scope_items"("product_id");
CREATE UNIQUE INDEX "pool_redemptions_license_id_user_id_product_id_key" ON "pool_redemptions"("license_id", "user_id", "product_id");
ALTER TABLE "program_items" ADD CONSTRAINT "program_items_product_id_product_type_fkey" FOREIGN KEY ("product_id", "product_type") REFERENCES "products"("id", "type") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "pool_redemptions" ADD CONSTRAINT "pool_redemptions_product_id_product_type_fkey" FOREIGN KEY ("product_id", "product_type") REFERENCES "products"("id", "type") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "coupon_scope_items" ADD CONSTRAINT "coupon_scope_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "program_items" ADD CONSTRAINT "program_items_no_plan" CHECK ("product_type" <> 'PLAN');
ALTER TABLE "pool_redemptions" ADD CONSTRAINT "pool_redemptions_no_plan" CHECK ("product_type" <> 'PLAN');
ALTER TABLE "coupon_scope_items" ADD CONSTRAINT "coupon_scope_items_target_matches_kind" CHECK (
  num_nonnulls("item_type", "product_id", "organization_id") = 1 AND
  CASE "kind" WHEN 'ITEM_TYPE' THEN "item_type" IS NOT NULL
              WHEN 'PRODUCT' THEN "product_id" IS NOT NULL
              ELSE "organization_id" IS NOT NULL END
);

-- Each table holds one type, so with the keys above a product can't be two things, or have a row of another type.
ALTER TABLE "courses" ADD CONSTRAINT "courses_product_type_fixed" CHECK ("product_type" = 'COURSE');
ALTER TABLE "projects" ADD CONSTRAINT "projects_product_type_fixed" CHECK ("product_type" = 'PROJECT');
ALTER TABLE "subscription_plans" ADD CONSTRAINT "subscription_plans_product_type_fixed" CHECK ("product_type" = 'PLAN');

ALTER TABLE "products" ADD CONSTRAINT "products_seller_matches_type"
  CHECK (("type" = 'PLAN') = ("organization_id" IS NULL));
-- A project on sale has a version that is. It never waits for staff itself: its open version does.
ALTER TABLE "products" ADD CONSTRAINT "products_project_fields" CHECK (
  CASE WHEN "type" = 'PROJECT' THEN
    "summary" IS NOT NULL AND "status" <> 'IN_REVIEW' AND ("status" <> 'PUBLISHED' OR "published_version_id" IS NOT NULL)
  ELSE "published_version_id" IS NULL END
);

-- src/lib/catalog.ts searches with exactly this expression.
CREATE INDEX "products_fts_idx" ON "products" USING GIN (
  to_tsvector('english', coalesce("title", '') || ' ' || coalesce("summary", ''))
);

-- ─── Part 4: guards ──────────────────────────────────────────────────────────────────────────────

CREATE TRIGGER "products_version_approved" BEFORE INSERT OR UPDATE OF "published_version_id" ON "products"
  FOR EACH ROW EXECUTE FUNCTION project_version_must_be_approved('published_version_id');

-- What it is and who sells it never change: prices, orders and the books are about exactly that.
CREATE TRIGGER "products_identity_immutable"
  BEFORE UPDATE OF "id", "type", "organization_id" ON "products" FOR EACH ROW
  WHEN ((OLD."id", OLD."type", OLD."organization_id") IS DISTINCT FROM (NEW."id", NEW."type", NEW."organization_id"))
  EXECUTE FUNCTION reject_mutation();

-- Every product has its course, project or plan by the time the transaction ends. The keys above allow no second one.
CREATE FUNCTION product_has_its_row() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE product_id uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD."id" ELSE NEW."id" END;
BEGIN
  IF EXISTS (
    SELECT 1 FROM "products" p WHERE p."id" = product_id
       AND NOT EXISTS (SELECT 1 FROM "courses" c WHERE c."id" = p."id")
       AND NOT EXISTS (SELECT 1 FROM "projects" j WHERE j."id" = p."id")
       AND NOT EXISTS (SELECT 1 FROM "subscription_plans" s WHERE s."id" = p."id")
  ) THEN
    RAISE EXCEPTION 'product % has no course, project or plan', product_id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "products_have_their_row" AFTER INSERT ON "products"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION product_has_its_row();
CREATE CONSTRAINT TRIGGER "courses_leave_no_product" AFTER DELETE ON "courses"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION product_has_its_row();
CREATE CONSTRAINT TRIGGER "projects_leave_no_product" AFTER DELETE ON "projects"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION product_has_its_row();
CREATE CONSTRAINT TRIGGER "subscription_plans_leave_no_product" AFTER DELETE ON "subscription_plans"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION product_has_its_row();

-- A price stays with what it was made for: orders and the price history point at it.
CREATE TRIGGER "prices_target_immutable"
  BEFORE UPDATE OF "product_id", "product_type", "cohort_id" ON "prices" FOR EACH ROW
  WHEN ((OLD."product_id", OLD."product_type", OLD."cohort_id")
        IS DISTINCT FROM (NEW."product_id", NEW."product_type", NEW."cohort_id"))
  EXECUTE FUNCTION reject_mutation();

-- A line for a seat was priced as that seat, and a line for the course as the course. The key above can't say "or null".
CREATE FUNCTION order_item_price_matches_cohort() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "prices" p WHERE p."id" = NEW."price_id" AND p."cohort_id" IS DISTINCT FROM NEW."cohort_id"
  ) THEN
    RAISE EXCEPTION 'price % is for another cohort, or for the course itself', NEW."price_id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "order_items_price_matches_cohort" BEFORE INSERT OR UPDATE OF "price_id", "cohort_id" ON "order_items"
  FOR EACH ROW EXECUTE FUNCTION order_item_price_matches_cohort();

-- ─── Part 5: price history ───────────────────────────────────────────────────────────────────────

-- "On sale" is `isPurchasable` in src/lib/commerce/pricing.ts, with self-paced access for a course and an open cohort for
-- a seat, exactly as before; only where the facts are has changed. One save can now write two tables (a course's
-- visibility and its self-paced switch), so the history is written when the transaction ends: it then sees both, and
-- there is one row for the save instead of one for a state that nobody could ever see.
CREATE OR REPLACE FUNCTION record_price_periods(changed uuid[]) RETURNS void
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  -- A publication and a new price at the same moment wait for each other here, so the later one sees both.
  PERFORM 1 FROM "prices" WHERE "id" = ANY (changed) ORDER BY "id" FOR NO KEY UPDATE;
  INSERT INTO "price_periods" ("id", "price_id", "amount_minor", "on_sale", "reduced", "started_at")
  SELECT gen_random_uuid(), p."id", p."amount_minor", p."on_sale", p."reduced",
         -- Two changes within a millisecond keep their order.
         greatest(date_trunc('milliseconds', clock_timestamp()), last."started_at" + interval '1 millisecond')
    FROM (
      SELECT pr."id", pr."amount_minor",
             coalesce(pr."compare_at_minor" > pr."amount_minor", false) AS "reduced",
             pr."active" AND (pr."product_type" = 'PLAN' OR (
               pd."status" = 'PUBLISHED' AND pd."visibility" <> 'PRIVATE'
               AND o."status" = 'APPROVED' AND o."sell_status" = 'APPROVED'
               AND CASE WHEN pr."cohort_id" IS NOT NULL THEN ch."status" = 'OPEN'
                        ELSE coalesce(c."self_paced_enabled", true) END
             )) AS "on_sale"
        FROM "prices" pr
        JOIN "products" pd ON pd."id" = pr."product_id"
        LEFT JOIN "organizations" o ON o."id" = pd."organization_id"
        LEFT JOIN "courses" c ON c."id" = pr."product_id"
        LEFT JOIN "cohorts" ch ON ch."id" = pr."cohort_id"
       WHERE pr."id" = ANY (changed)
    ) p
    LEFT JOIN LATERAL (
      SELECT * FROM "price_periods" pp WHERE pp."price_id" = p."id" ORDER BY pp."started_at" DESC LIMIT 1
    ) last ON true
   WHERE (p."amount_minor", p."on_sale", p."reduced")
         IS DISTINCT FROM (last."amount_minor", last."on_sale", last."reduced");
END $$;

-- For the tables that decide whether something is on sale. NEW."id" is the product, course, cohort or organization.
CREATE OR REPLACE FUNCTION price_periods_on_item() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM record_price_periods(ARRAY(
    SELECT pr."id" FROM "prices" pr
     WHERE CASE TG_TABLE_NAME
             WHEN 'cohorts' THEN pr."cohort_id" = NEW."id"
             WHEN 'organizations' THEN pr."product_id" IN
               (SELECT pd."id" FROM "products" pd WHERE pd."organization_id" = NEW."id")
             ELSE pr."product_id" = NEW."id"
           END));
  RETURN NULL;
END $$;

DROP TRIGGER "prices_record_period" ON "prices";
DROP TRIGGER "courses_record_price_periods" ON "courses";
DROP TRIGGER "projects_record_price_periods" ON "projects";
DROP TRIGGER "cohorts_record_price_periods" ON "cohorts";
DROP TRIGGER "organizations_record_price_periods" ON "organizations";
CREATE CONSTRAINT TRIGGER "prices_record_period"
  AFTER INSERT OR UPDATE ON "prices" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  EXECUTE FUNCTION price_periods_on_price();
CREATE CONSTRAINT TRIGGER "products_record_price_periods"
  AFTER UPDATE OF "status", "visibility" ON "products" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN ((OLD."status", OLD."visibility") IS DISTINCT FROM (NEW."status", NEW."visibility"))
  EXECUTE FUNCTION price_periods_on_item();
CREATE CONSTRAINT TRIGGER "courses_record_price_periods"
  AFTER UPDATE OF "self_paced_enabled" ON "courses" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (OLD."self_paced_enabled" IS DISTINCT FROM NEW."self_paced_enabled")
  EXECUTE FUNCTION price_periods_on_item();
CREATE CONSTRAINT TRIGGER "cohorts_record_price_periods"
  AFTER UPDATE OF "status" ON "cohorts" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (OLD."status" IS DISTINCT FROM NEW."status")
  EXECUTE FUNCTION price_periods_on_item();
CREATE CONSTRAINT TRIGGER "organizations_record_price_periods"
  AFTER UPDATE OF "status", "sell_status" ON "organizations" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN ((OLD."status", OLD."sell_status") IS DISTINCT FROM (NEW."status", NEW."sell_status"))
  EXECUTE FUNCTION price_periods_on_item();

-- TEMPORARY, until the code writes `products` itself: a course, project or plan written the old way gets its product.
-- Triggers of one event run in the order of their names, so the capital letters put this before the key check (RI_…).
CREATE FUNCTION mirror_product() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE p "products";
BEGIN
  p."id" := NEW."id";
  p."type" := NEW."product_type";
  p."visibility" := 'MARKETPLACE';
  p."tags" := ARRAY[]::text[];
  p."created_at" := NEW."created_at";
  p."updated_at" := NEW."updated_at";
  IF NEW."product_type" = 'PLAN' THEN
    p."title" := NEW."name";
    p."slug" := NEW."code";
    p."status" := CASE WHEN NEW."active" THEN 'PUBLISHED' ELSE 'ARCHIVED' END;
  ELSE
    p."organization_id" := NEW."organization_id";
    p."created_by_id" := NEW."created_by_id";
    p."title" := NEW."title";
    p."slug" := NEW."slug";
    p."status" := NEW."status";
    p."visibility" := NEW."visibility";
    p."category_id" := NEW."category_id";
    p."tags" := NEW."tags";
    p."thumbnail_asset_id" := NEW."thumbnail_asset_id";
    p."published_at" := NEW."published_at";
    IF NEW."product_type" = 'COURSE' THEN
      p."summary" := NEW."subtitle";
    ELSE
      p."summary" := NEW."summary";
      p."published_version_id" := NEW."published_version_id";
    END IF;
  END IF;
  INSERT INTO "products" SELECT p.* ON CONFLICT ("id") DO UPDATE SET
    "created_by_id" = EXCLUDED."created_by_id", "title" = EXCLUDED."title", "slug" = EXCLUDED."slug",
    "summary" = EXCLUDED."summary", "status" = EXCLUDED."status", "visibility" = EXCLUDED."visibility",
    "category_id" = EXCLUDED."category_id", "tags" = EXCLUDED."tags",
    "thumbnail_asset_id" = EXCLUDED."thumbnail_asset_id", "published_version_id" = EXCLUDED."published_version_id",
    "published_at" = EXCLUDED."published_at", "updated_at" = EXCLUDED."updated_at";
  RETURN NULL;
END $$;
CREATE TRIGGER "MIRROR_product" AFTER INSERT OR UPDATE ON "courses" FOR EACH ROW EXECUTE FUNCTION mirror_product();
CREATE TRIGGER "MIRROR_product" AFTER INSERT OR UPDATE ON "projects" FOR EACH ROW EXECUTE FUNCTION mirror_product();
CREATE TRIGGER "MIRROR_product" AFTER INSERT OR UPDATE ON "subscription_plans" FOR EACH ROW EXECUTE FUNCTION mirror_product();

-- Close the new table and functions to Supabase's Data API: row-level security with no policies, and no privileges.
ALTER TABLE "products" ENABLE ROW LEVEL SECURITY;
REVOKE EXECUTE ON FUNCTION product_has_its_row(), order_item_price_matches_cohort(), mirror_product() FROM PUBLIC;
DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON TABLE public."products" FROM %I', role_name);
      EXECUTE format('REVOKE ALL ON FUNCTION public.product_has_its_row(), public.order_item_price_matches_cohort(), '
        'public.mirror_product() FROM %I', role_name);
    END IF;
  END LOOP;
END $$;
