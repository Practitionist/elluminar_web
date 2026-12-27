-- Uploaded video (ADR 0032): what an upload needs to know, recordings of cohort classes, and two limits. Only adds.
-- A new enum value can't be used in the transaction that adds it, so no rule below names one.

-- CreateEnum
CREATE TYPE "VideoFailure" AS ENUM ('NOT_A_VIDEO', 'TOO_LONG', 'DAMAGED', 'MISSING', 'UNKNOWN');

-- AlterEnum
ALTER TYPE "VideoProvider" ADD VALUE 'CLOUDFLARE_STREAM';

-- AlterEnum
ALTER TYPE "WebhookProvider" ADD VALUE 'CLOUDFLARE_STREAM';

-- AlterTable
ALTER TABLE "live_sessions" ADD COLUMN     "is_recorded" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "recording_checked_at" TIMESTAMPTZ(3),
ADD COLUMN     "recording_checked_by_id" UUID;

-- AlterTable
ALTER TABLE "video_assets" ADD COLUMN     "failure" "VideoFailure",
ADD COLUMN     "remove_requested_at" TIMESTAMPTZ(3),
ADD COLUMN     "reserved_sec" INTEGER,
ADD COLUMN     "size_bytes" BIGINT,
ADD COLUMN     "target_lesson_id" UUID,
ADD COLUMN     "target_live_session_id" UUID;

-- AlterTable
ALTER TABLE "platform_settings" ADD COLUMN     "video_monthly_minutes" INTEGER NOT NULL DEFAULT 20000,
ADD COLUMN     "video_studio_minutes" INTEGER NOT NULL DEFAULT 3000;

-- CreateIndex
CREATE UNIQUE INDEX "live_sessions_organization_id_id_key" ON "live_sessions"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "video_assets_target_lesson_id_key" ON "video_assets"("target_lesson_id");

-- CreateIndex
CREATE UNIQUE INDEX "video_assets_target_live_session_id_key" ON "video_assets"("target_live_session_id");

-- AddForeignKey
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_recording_checked_by_id_fkey" FOREIGN KEY ("recording_checked_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "video_assets" ADD CONSTRAINT "video_assets_organization_id_target_lesson_id_fkey" FOREIGN KEY ("organization_id", "target_lesson_id") REFERENCES "lessons"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "video_assets" ADD CONSTRAINT "video_assets_organization_id_target_live_session_id_fkey" FOREIGN KEY ("organization_id", "target_live_session_id") REFERENCES "live_sessions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ─── Hand-written invariants ─────────────────────────────────────────────────────────────────────

-- An upload is for one lesson or one class.
ALTER TABLE "video_assets" ADD CONSTRAINT "video_assets_one_target"
  CHECK (num_nonnulls("target_lesson_id", "target_live_session_id") <= 1);
ALTER TABLE "video_assets" ADD CONSTRAINT "video_assets_amounts_positive"
  CHECK ("reserved_sec" > 0 AND "size_bytes" > 0 AND "duration_sec" >= 0);
ALTER TABLE "video_assets" ADD CONSTRAINT "video_assets_failure_matches_status"
  CHECK ("failure" IS NULL OR "status" = 'FAILED');

-- Mentor calls, kickoffs and defenses are never recorded.
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_recording_only_of_cohort_class" CHECK (
  "purpose" = 'COHORT_CLASS'
  OR (NOT "is_recorded" AND "recording_video_asset_id" IS NULL AND "recording_lesson_id" IS NULL
      AND "recording_checked_at" IS NULL)
);
-- A recording is of a class that students knew was recorded, and somebody checked who is in it.
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_recording_announced_and_checked"
  CHECK ("recording_video_asset_id" IS NULL OR ("is_recorded" AND "recording_checked_at" IS NOT NULL));
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_recording_checked_by_someone"
  CHECK (("recording_checked_at" IS NULL) = ("recording_checked_by_id" IS NULL));

ALTER TABLE "platform_settings" ADD CONSTRAINT "platform_settings_video_minutes_positive"
  CHECK ("video_studio_minutes" > 0 AND "video_monthly_minutes" > 0);

-- Off until the owner has approved the wording students see (ADR 0032). Switched on at /admin/flags.
INSERT INTO "feature_flags" ("id", "key", "description", "enabled", "updated_at")
VALUES (gen_random_uuid(), 'class-recordings', 'Teachers can add a recording to a class of a cohort. Turn on only after the wording is approved.', false, now())
ON CONFLICT ("key") DO NOTHING;
