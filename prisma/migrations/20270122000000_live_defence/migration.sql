-- The live defense (issue #43, ADR 0040): how many more staff allowed, and what a completed one rests on. Only adds; two
-- functions get one more rule each and stay as they were otherwise. No code wrote a defense before this migration.

-- AlterTable
ALTER TABLE "project_runs" ADD COLUMN     "extra_defenses" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE UNIQUE INDEX "project_reviews_one_defense_per_call_key" ON "project_reviews"("live_session_id") WHERE (live_session_id IS NOT NULL AND status = 'COMPLETED' AND second_mark_of_id IS NULL);

-- ═════════════════════════════════════════════════════════════════════════════
-- Hand-written invariants
-- ═════════════════════════════════════════════════════════════════════════════

ALTER TABLE "project_runs" ADD CONSTRAINT "project_runs_extra_defenses_nonnegative" CHECK ("extra_defenses" >= 0);

-- As in 0_init, and new: a defense is completed for a call that was held, by the mentor it was planned with.
CREATE OR REPLACE FUNCTION project_reviews_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  target record;
  appealed boolean;
BEGIN
  IF TG_OP <> 'INSERT' AND OLD."status" = 'COMPLETED' THEN
    RAISE EXCEPTION '% on a completed review is not allowed: record an appeal instead', TG_OP
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;

  IF coalesce(NEW."supersedes_review_id", NEW."second_mark_of_id") IS NOT NULL THEN
    SELECT r."status", r."reviewer_id" INTO target FROM "project_reviews" r
     WHERE r."id" = coalesce(NEW."supersedes_review_id", NEW."second_mark_of_id");
    IF target."status" IS DISTINCT FROM 'COMPLETED' THEN
      RAISE EXCEPTION 'an appeal or second mark needs a completed review' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW."second_mark_of_id" IS NOT NULL AND NEW."reviewer_id" = target."reviewer_id" THEN
      RAISE EXCEPTION 'a second mark is made by a different reviewer' USING ERRCODE = 'check_violation';
    END IF;
    appealed := EXISTS (
      SELECT 1 FROM "verdict_appeals" a
       WHERE a."project_review_id" = NEW."supersedes_review_id" AND a."status" = 'ACCEPTED'
    );
    IF appealed AND NEW."reviewer_id" = target."reviewer_id" THEN
      RAISE EXCEPTION 'an appealed marking is replaced by a different reviewer' USING ERRCODE = 'check_violation';
    END IF;
    IF appealed AND NEW."status" = 'COMPLETED' AND EXISTS (
      SELECT 1 FROM "reviewed_submissions" w WHERE w."project_review_id" = NEW."supersedes_review_id"
    ) AND EXISTS (
      SELECT 1 FROM "reviewed_submissions" w
       WHERE w."project_review_id" IN (NEW."id", NEW."supersedes_review_id")
       GROUP BY w."step_submission_id" HAVING count(*) <> 2
    ) THEN
      RAISE EXCEPTION 'an appealed marking is replaced by one about the same hand-ins' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF num_nonnulls(NEW."reviewer_id", NEW."mentor_assignment_id") = 2 AND NOT EXISTS (
    SELECT 1 FROM "mentor_assignments" a JOIN "mentor_profiles" m ON m."id" = a."mentor_profile_id"
     WHERE a."id" = NEW."mentor_assignment_id" AND m."user_id" = NEW."reviewer_id"
  ) THEN
    RAISE EXCEPTION 'the reviewer is not the mentor of this assignment' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."live_session_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "live_sessions" s WHERE s."id" = NEW."live_session_id" AND s."purpose" = 'DEFENSE'
  ) THEN
    RAISE EXCEPTION 'a defense review needs a DEFENSE session' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."live_session_id" IS NOT NULL AND NEW."status" = 'COMPLETED' AND NEW."second_mark_of_id" IS NULL AND NOT EXISTS (
    SELECT 1 FROM "live_sessions" s
     WHERE s."id" = NEW."live_session_id" AND s."outcome" = 'HELD' AND s."mentor_assignment_id" = NEW."mentor_assignment_id"
  ) THEN
    RAISE EXCEPTION 'a defense is decided by the mentor who held the call' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- As in 20270114000000_review_needs_evidence, and new: a defense is never recorded, so its evidence is the call that was held
-- (above) and the reason that the mentor writes.
CREATE OR REPLACE FUNCTION project_reviews_need_evidence() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW."kind" = 'MENTOR_CHECKPOINT' AND NEW."step_submission_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "reviewed_submissions" w
     WHERE w."project_review_id" = NEW."id" AND w."step_submission_id" = NEW."step_submission_id"
  ) THEN
    RAISE EXCEPTION 'a completed step review names the hand-in it looked at' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."kind" = 'MENTOR_FINAL' AND NOT EXISTS (
    SELECT 1 FROM "reviewed_submissions" w WHERE w."project_review_id" = NEW."id"
  ) AND EXISTS (
    SELECT 1 FROM "step_submissions" s JOIN "project_steps" p ON p."id" = s."project_step_id"
     WHERE s."project_run_id" = NEW."project_run_id" AND (p."is_review_checkpoint" OR NOT EXISTS (
       SELECT 1 FROM "project_steps" o
        WHERE o."project_version_id" = p."project_version_id" AND o."is_review_checkpoint"
     ))
  ) THEN
    RAISE EXCEPTION 'a final marking names the hand-ins it looked at' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."kind" = 'DEFENSE' AND (NEW."summary" IS NULL OR btrim(NEW."summary") = '') THEN
    RAISE EXCEPTION 'a completed defense says why' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
