-- Reviews of courses and projects by people who took them (issue #134, ADR 0039): the review, what it said before a change,
-- and reports of it. Only adds. The new key on "project_runs" lets a review name a run together with its person and project.

-- CreateEnum
CREATE TYPE "ProductReviewSource" AS ENUM ('BOUGHT', 'MEMBERSHIP', 'ORGANIZATION', 'FREE');

-- CreateEnum
CREATE TYPE "ProductReviewStatus" AS ENUM ('PUBLISHED', 'HELD', 'TAKEN_DOWN', 'DELETED');

-- CreateEnum
CREATE TYPE "ReviewRemovalReason" AS ENUM ('INSULT', 'PERSONAL_DATA', 'ADVERTISING', 'NOT_ABOUT_ITEM', 'UNLAWFUL');

-- AlterEnum
ALTER TYPE "ConsentPurpose" ADD VALUE 'REVIEW_NAME_PUBLIC';

-- CreateTable
CREATE TABLE "product_reviews" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "enrollment_id" UUID,
    "project_run_id" UUID,
    "source" "ProductReviewSource" NOT NULL,
    "stars" INTEGER NOT NULL,
    "body" TEXT,
    "show_name" BOOLEAN NOT NULL DEFAULT false,
    "says_passed" BOOLEAN NOT NULL DEFAULT false,
    "status" "ProductReviewStatus" NOT NULL,
    "taken_down_reason" "ReviewRemovalReason",
    "taken_down_by_id" UUID,
    "taken_down_at" TIMESTAMPTZ(3),
    "answer" TEXT,
    "answered_by_id" UUID,
    "answered_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "edited_at" TIMESTAMPTZ(3),
    "deleted_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "product_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_review_versions" (
    "id" UUID NOT NULL,
    "review_id" UUID NOT NULL,
    "stars" INTEGER NOT NULL,
    "body" TEXT NOT NULL,
    "replaced_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_review_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_review_reports" (
    "id" UUID NOT NULL,
    "review_id" UUID NOT NULL,
    "reporter_id" UUID NOT NULL,
    "reason" "ReviewRemovalReason" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "handled_at" TIMESTAMPTZ(3),
    "handled_by_id" UUID,

    CONSTRAINT "product_review_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "product_reviews_product_id_status_created_at_idx" ON "product_reviews"("product_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "product_reviews_status_created_at_idx" ON "product_reviews"("status", "created_at");

-- CreateIndex
CREATE INDEX "product_reviews_enrollment_id_idx" ON "product_reviews"("enrollment_id");

-- CreateIndex
CREATE INDEX "product_reviews_project_run_id_idx" ON "product_reviews"("project_run_id");

-- CreateIndex
CREATE INDEX "product_reviews_taken_down_by_id_idx" ON "product_reviews"("taken_down_by_id");

-- CreateIndex
CREATE INDEX "product_reviews_answered_by_id_idx" ON "product_reviews"("answered_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_reviews_user_id_product_id_key" ON "product_reviews"("user_id", "product_id");

-- CreateIndex
CREATE INDEX "product_review_versions_review_id_idx" ON "product_review_versions"("review_id");

-- CreateIndex
CREATE INDEX "product_review_versions_replaced_at_idx" ON "product_review_versions"("replaced_at");

-- CreateIndex
CREATE INDEX "product_review_reports_handled_at_idx" ON "product_review_reports"("handled_at");

-- CreateIndex
CREATE INDEX "product_review_reports_reporter_id_idx" ON "product_review_reports"("reporter_id");

-- CreateIndex
CREATE INDEX "product_review_reports_handled_by_id_idx" ON "product_review_reports"("handled_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_review_reports_review_id_reporter_id_key" ON "product_review_reports"("review_id", "reporter_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_runs_user_id_project_id_id_key" ON "project_runs"("user_id", "project_id", "id");

-- AddForeignKey
ALTER TABLE "product_reviews" ADD CONSTRAINT "product_reviews_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_reviews" ADD CONSTRAINT "product_reviews_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_reviews" ADD CONSTRAINT "product_reviews_user_id_product_id_enrollment_id_fkey" FOREIGN KEY ("user_id", "product_id", "enrollment_id") REFERENCES "enrollments"("user_id", "course_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_reviews" ADD CONSTRAINT "product_reviews_user_id_product_id_project_run_id_fkey" FOREIGN KEY ("user_id", "product_id", "project_run_id") REFERENCES "project_runs"("user_id", "project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_reviews" ADD CONSTRAINT "product_reviews_taken_down_by_id_fkey" FOREIGN KEY ("taken_down_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_reviews" ADD CONSTRAINT "product_reviews_answered_by_id_fkey" FOREIGN KEY ("answered_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_review_versions" ADD CONSTRAINT "product_review_versions_review_id_fkey" FOREIGN KEY ("review_id") REFERENCES "product_reviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_review_reports" ADD CONSTRAINT "product_review_reports_review_id_fkey" FOREIGN KEY ("review_id") REFERENCES "product_reviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_review_reports" ADD CONSTRAINT "product_review_reports_reporter_id_fkey" FOREIGN KEY ("reporter_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_review_reports" ADD CONSTRAINT "product_review_reports_handled_by_id_fkey" FOREIGN KEY ("handled_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ═════════════════════════════════════════════════════════════════════════════
-- Hand-written invariants
-- ═════════════════════════════════════════════════════════════════════════════

-- The proof. That it belongs to this person and this product is the business of the two foreign keys through three ids.
ALTER TABLE "product_reviews" ADD CONSTRAINT "product_reviews_exactly_one_proof" CHECK (
  num_nonnulls("enrollment_id", "project_run_id") = 1
);
ALTER TABLE "product_reviews" ADD CONSTRAINT "product_reviews_stars_range" CHECK ("stars" BETWEEN 1 AND 5);
ALTER TABLE "product_reviews" ADD CONSTRAINT "product_reviews_says_passed_of_project" CHECK (
  NOT "says_passed" OR "project_run_id" IS NOT NULL
);
-- A deleted review keeps no text, no answer and no name.
ALTER TABLE "product_reviews" ADD CONSTRAINT "product_reviews_text_unless_deleted" CHECK (
  ("status" = 'DELETED') = ("body" IS NULL) AND
  ("status" = 'DELETED') = ("deleted_at" IS NOT NULL) AND
  ("body" IS NULL OR char_length("body") BETWEEN 20 AND 2000) AND
  ("status" <> 'DELETED' OR ("answer" IS NULL AND NOT "show_name" AND NOT "says_passed"))
);
ALTER TABLE "product_reviews" ADD CONSTRAINT "product_reviews_taken_down_complete" CHECK (
  ("status" = 'TAKEN_DOWN') = ("taken_down_reason" IS NOT NULL) AND
  num_nonnulls("taken_down_reason", "taken_down_by_id", "taken_down_at") IN (0, 3)
);
ALTER TABLE "product_reviews" ADD CONSTRAINT "product_reviews_answer_complete" CHECK (
  num_nonnulls("answer", "answered_by_id", "answered_at") IN (0, 3) AND
  ("answer" IS NULL OR char_length("answer") BETWEEN 2 AND 2000)
);
ALTER TABLE "product_review_versions" ADD CONSTRAINT "product_review_versions_stars_range" CHECK ("stars" BETWEEN 1 AND 5);
ALTER TABLE "product_review_reports" ADD CONSTRAINT "product_review_reports_handled_has_date" CHECK (
  "handled_by_id" IS NULL OR "handled_at" IS NOT NULL
);

-- Closed to the Supabase Data API, like every table.
ALTER TABLE "product_reviews" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "product_review_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "product_review_reports" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format(
        'REVOKE ALL ON TABLE "product_reviews", "product_review_versions", "product_review_reports" FROM %I', role_name);
    END IF;
  END LOOP;
END $$;
