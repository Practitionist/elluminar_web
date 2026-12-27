-- Removes the columns, enum values and tables that nothing uses, and writes what a step hands in on the step itself
-- (issue #113, step 2). The changes `prisma migrate diff` lists, put together by hand and grouped by table.
--
-- Dropping a column also drops its foreign key, its indexes and every CHECK that names it, so a CHECK that covers other
-- columns too is written again below. Postgres cannot remove an enum value, so such a type is replaced; a row that still
-- has a removed value stops this migration. Whatever compares a column with its old type goes first and comes back after.

-- ─── People and organizations ────────────────────────────────────────────────────────────────────
ALTER TABLE "users" DROP COLUMN "pseudonymous_id";

ALTER TABLE "organizations"
  DROP COLUMN "logo_asset_id",
  DROP COLUMN "banner_asset_id",
  DROP COLUMN "accent_color",
  DROP COLUMN "creator_plan";
DROP TYPE "CreatorPlan";

ALTER TABLE "invitations" DROP COLUMN "kind";
DROP TYPE "InvitationKind";

-- ─── Courses and projects ────────────────────────────────────────────────────────────────────────
ALTER TABLE "categories" DROP COLUMN "parent_id";

-- UNLISTED: "listed nowhere" is the visibility PRIVATE. The two triggers of 20261227200000 name the status.
DROP TRIGGER "courses_record_price_periods" ON "courses";
DROP TRIGGER "projects_record_price_periods" ON "projects";
ALTER TYPE "PublishStatus" RENAME TO "PublishStatus_old";
CREATE TYPE "PublishStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'PUBLISHED', 'ARCHIVED');
ALTER TABLE "courses"
  ALTER COLUMN "status" DROP DEFAULT,
  ALTER COLUMN "status" TYPE "PublishStatus" USING ("status"::text::"PublishStatus"),
  ALTER COLUMN "status" SET DEFAULT 'DRAFT';
ALTER TABLE "projects"
  DROP COLUMN "difficulty",
  ALTER COLUMN "status" DROP DEFAULT,
  ALTER COLUMN "status" TYPE "PublishStatus" USING ("status"::text::"PublishStatus"),
  ALTER COLUMN "status" SET DEFAULT 'DRAFT';
DROP TYPE "PublishStatus_old";
CREATE TRIGGER "courses_record_price_periods"
  AFTER UPDATE OF "status", "visibility", "self_paced_enabled" ON "courses" FOR EACH ROW
  WHEN ((OLD."status", OLD."visibility", OLD."self_paced_enabled")
        IS DISTINCT FROM (NEW."status", NEW."visibility", NEW."self_paced_enabled"))
  EXECUTE FUNCTION price_periods_on_item();
CREATE TRIGGER "projects_record_price_periods"
  AFTER UPDATE OF "status", "visibility" ON "projects" FOR EACH ROW
  WHEN ((OLD."status", OLD."visibility") IS DISTINCT FROM (NEW."status", NEW."visibility"))
  EXECUTE FUNCTION price_periods_on_item();

ALTER TABLE "cohorts"
  DROP COLUMN "enrollment_opens_at",
  DROP COLUMN "community_url",
  DROP COLUMN "timezone";
ALTER TABLE "live_sessions" DROP COLUMN "timezone";
ALTER TABLE "quizzes" DROP COLUMN "shuffle_options";

-- A list of short texts that nothing points at. The existing ones are copied in their order.
ALTER TABLE "milestones"
  DROP COLUMN "weight_bps",
  ADD COLUMN "deliverables" TEXT[] DEFAULT ARRAY[]::TEXT[];
UPDATE "milestones" m SET "deliverables" = d."labels"
  FROM (
    SELECT "milestone_id", array_agg("label" ORDER BY "position") AS "labels"
      FROM "milestone_deliverables" GROUP BY "milestone_id"
  ) d
 WHERE d."milestone_id" = m."id";
DROP TABLE "milestone_deliverables";

ALTER TABLE "mentor_profiles"
  DROP COLUMN "languages",
  DROP COLUMN "timezone";

-- ─── Money ───────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE "prices"
  DROP COLUMN "effective_from",
  DROP COLUMN "effective_to";

-- What a price was is evidence for the lowest price of the last 30 days, so it is not deleted with the price.
ALTER TABLE "price_periods" DROP CONSTRAINT "price_periods_price_id_fkey";
ALTER TABLE "price_periods" ADD CONSTRAINT "price_periods_price_id_fkey" FOREIGN KEY ("price_id") REFERENCES "prices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "orders" DROP COLUMN "billing_country";

-- `payments_reversal_complete` compares the status as text, so it survives the new type.
ALTER TYPE "PaymentStatus" RENAME TO "PaymentStatus_old";
CREATE TYPE "PaymentStatus" AS ENUM ('CREATED', 'CAPTURED', 'FAILED', 'REFUNDED', 'PARTIALLY_REFUNDED', 'REVERSED');
ALTER TABLE "payments"
  ALTER COLUMN "status" DROP DEFAULT,
  ALTER COLUMN "status" TYPE "PaymentStatus" USING ("status"::text::"PaymentStatus"),
  ALTER COLUMN "status" SET DEFAULT 'CREATED';
DROP TYPE "PaymentStatus_old";

ALTER TABLE "subscriptions"
  DROP COLUMN "origin_order_item_id",
  DROP COLUMN "pending_plan_id",
  DROP COLUMN "pending_interval",
  DROP COLUMN "resumes_at",
  DROP COLUMN "trial_ends_at";

ALTER TABLE "subscription_plans" DROP CONSTRAINT "subscription_plans_bps_range";
ALTER TABLE "subscription_plans"
  DROP COLUMN "trial_days",
  DROP COLUMN "cohort_access",
  DROP COLUMN "priority_mentor_matching",
  DROP COLUMN "hiring_visibility",
  DROP COLUMN "placement_support",
  DROP COLUMN "portfolio_tier",
  DROP COLUMN "creator_commission_bps",
  DROP COLUMN "creator_priority_support";
ALTER TABLE "subscription_plans" ADD CONSTRAINT "subscription_plans_bps_range"
  CHECK ("capstone_discount_bps" BETWEEN 0 AND 10000 AND "ala_carte_discount_bps" BETWEEN 0 AND 10000);
DROP TYPE "CohortAccessLevel";
DROP TYPE "PortfolioTier";

-- The guard of 20261226120000 without the PDF: an invoice is printed from its page.
CREATE OR REPLACE FUNCTION invoices_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  allowed "invoices"%ROWTYPE;
  paid_for record;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'DELETE on invoices is not allowed: issue a credit note' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    allowed := OLD;
    IF OLD."payment_id" IS NULL THEN allowed."payment_id" := NEW."payment_id"; END IF;
    IF OLD."voided_at" IS NULL THEN allowed."voided_at" := NEW."voided_at"; END IF;
    IF NEW IS DISTINCT FROM allowed THEN
      RAISE EXCEPTION 'UPDATE on invoices is not allowed: an issued invoice is final' USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  IF NEW."payment_id" IS NOT NULL THEN
    SELECT p."order_id", p."subscription_id", p."org_license_id" INTO paid_for FROM "payments" p WHERE p."id" = NEW."payment_id";
    IF (NEW."order_id", NEW."subscription_id", NEW."org_license_id")
       IS DISTINCT FROM (paid_for."order_id", paid_for."subscription_id", paid_for."org_license_id") THEN
      RAISE EXCEPTION 'invoice % is not for what its payment paid', NEW."number" USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
ALTER TABLE "invoices" DROP COLUMN "pdf_asset_id";

ALTER TABLE "payouts" DROP CONSTRAINT "payouts_reference_present";
ALTER TYPE "PayoutStatus" RENAME TO "PayoutStatus_old";
CREATE TYPE "PayoutStatus" AS ENUM ('DRAFT', 'PROCESSING', 'PAID', 'FAILED', 'CANCELLED');
ALTER TYPE "PayoutMethod" RENAME TO "PayoutMethod_old";
CREATE TYPE "PayoutMethod" AS ENUM ('BANK_TRANSFER', 'UPI', 'MANUAL');
ALTER TABLE "payouts"
  DROP COLUMN "period_end",
  DROP COLUMN "statement_asset_id",
  ALTER COLUMN "status" DROP DEFAULT,
  ALTER COLUMN "status" TYPE "PayoutStatus" USING ("status"::text::"PayoutStatus"),
  ALTER COLUMN "status" SET DEFAULT 'DRAFT',
  ALTER COLUMN "method" DROP DEFAULT,
  ALTER COLUMN "method" TYPE "PayoutMethod" USING ("method"::text::"PayoutMethod"),
  ALTER COLUMN "method" SET DEFAULT 'MANUAL';
DROP TYPE "PayoutStatus_old";
DROP TYPE "PayoutMethod_old";
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_reference_present" CHECK (
  ("status" <> 'PAID' OR "provider_ref" IS NOT NULL) AND
  ("provider_ref" IS NULL OR ("provider_ref" <> '' AND "provider_ref" = btrim("provider_ref")))
);

-- ─── Colleges, credentials and community ─────────────────────────────────────────────────────────
ALTER TABLE "program_cohorts" DROP COLUMN "timezone";

ALTER TYPE "CertificateLayout" RENAME TO "CertificateLayout_old";
CREATE TYPE "CertificateLayout" AS ENUM ('LANDSCAPE_A4');
ALTER TABLE "certificate_templates"
  ALTER COLUMN "layout" DROP DEFAULT,
  ALTER COLUMN "layout" TYPE "CertificateLayout" USING ("layout"::text::"CertificateLayout"),
  ALTER COLUMN "layout" SET DEFAULT 'LANDSCAPE_A4';
DROP TYPE "CertificateLayout_old";

ALTER TABLE "credentials" DROP COLUMN "pdf_asset_id";

-- Nothing wrote or read them. They come back, designed for it, with the portfolio editor (#46).
DROP TABLE "portfolio_links";
DROP TABLE "portfolio_featured_items";

ALTER TABLE "discussion_posts"
  DROP COLUMN "parent_post_id",
  DROP COLUMN "edited_at";

-- ─── Platform ────────────────────────────────────────────────────────────────────────────────────
ALTER TYPE "VideoStatus" RENAME TO "VideoStatus_old";
CREATE TYPE "VideoStatus" AS ENUM ('UPLOAD_PENDING', 'UPLOADING', 'PROCESSING', 'READY', 'FAILED');
ALTER TABLE "video_assets"
  DROP COLUMN "drm_enabled",
  DROP COLUMN "source_asset_id",
  ALTER COLUMN "status" DROP DEFAULT,
  ALTER COLUMN "status" TYPE "VideoStatus" USING ("status"::text::"VideoStatus"),
  ALTER COLUMN "status" SET DEFAULT 'UPLOAD_PENDING';
DROP TYPE "VideoStatus_old";

ALTER TABLE "webhook_events" DROP CONSTRAINT "webhook_events_mode_matches_provider";
ALTER TYPE "WebhookProvider" RENAME TO "WebhookProvider_old";
CREATE TYPE "WebhookProvider" AS ENUM ('RAZORPAY', 'FERMION');
ALTER TABLE "webhook_events" ALTER COLUMN "provider" TYPE "WebhookProvider" USING ("provider"::text::"WebhookProvider");
DROP TYPE "WebhookProvider_old";
ALTER TABLE "webhook_events" ADD CONSTRAINT "webhook_events_mode_matches_provider"
  CHECK (("provider" = 'RAZORPAY') = ("mode" IS NOT NULL));

-- This rewrites the table, so its append-only triggers stay on and never see an UPDATE.
ALTER TYPE "ActorKind" RENAME TO "ActorKind_old";
CREATE TYPE "ActorKind" AS ENUM ('USER', 'ADMIN', 'SYSTEM', 'AI');
ALTER TABLE "audit_logs"
  ALTER COLUMN "actor_kind" DROP DEFAULT,
  ALTER COLUMN "actor_kind" TYPE "ActorKind" USING ("actor_kind"::text::"ActorKind"),
  ALTER COLUMN "actor_kind" SET DEFAULT 'USER';
DROP TYPE "ActorKind_old";

ALTER TABLE "platform_settings" DROP CONSTRAINT "platform_settings_bps_range";
ALTER TABLE "platform_settings"
  DROP COLUMN "pro_commission_bps",
  DROP COLUMN "prices_include_tax",
  DROP COLUMN "default_refund_window_days",
  DROP COLUMN "refund_consumption_cap_bps";
ALTER TABLE "platform_settings" ADD CONSTRAINT "platform_settings_bps_range"
  CHECK ("gst_rate_bps" BETWEEN 0 AND 10000 AND "default_commission_bps" BETWEEN 0 AND 10000);

-- Its one setting was the review time, which is 3 days for every project (ADR 0024).
ALTER TABLE "mentor_fee_rates" DROP CONSTRAINT "mentor_fee_rates_tier_fkey";
DROP TABLE "project_tier_settings";
