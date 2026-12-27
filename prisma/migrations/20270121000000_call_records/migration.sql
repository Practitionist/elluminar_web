-- Each planned kickoff and defense is a row of its own (issue #43, ADR 0040): the mentor it was planned with, what became of
-- it, and the call it follows. Only adds; two rules of "live_sessions" are widened for the new purpose and for a call whose
-- meeting link comes later.
--
-- No row is written for projects from before: no hosted database has one. A project without rows gets them from its columns
-- the first time its kickoff changes (`kickoffCalls` in src/lib/learning/calls.ts).

-- CreateEnum
CREATE TYPE "CallOutcome" AS ENUM ('HELD', 'STUDENT_ABSENT', 'MENTOR_ABSENT', 'MOVED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "LiveSessionPurpose" ADD VALUE 'KICKOFF';

-- AlterTable
ALTER TABLE "live_sessions" ADD COLUMN     "mentor_assignment_id" UUID,
ADD COLUMN     "outcome" "CallOutcome",
ADD COLUMN     "outcome_at" TIMESTAMPTZ(3),
ADD COLUMN     "outcome_by_id" UUID,
ADD COLUMN     "replaces_session_id" UUID;

-- CreateIndex
CREATE INDEX "live_sessions_mentor_assignment_id_idx" ON "live_sessions"("mentor_assignment_id");

-- CreateIndex
CREATE INDEX "live_sessions_outcome_by_id_idx" ON "live_sessions"("outcome_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "live_sessions_project_run_id_purpose_id_key" ON "live_sessions"("project_run_id", "purpose", "id");

-- CreateIndex
CREATE UNIQUE INDEX "live_sessions_call_replaced_once_key" ON "live_sessions"("project_run_id", "purpose", "replaces_session_id");

-- CreateIndex
CREATE UNIQUE INDEX "live_sessions_one_planned_call_key" ON "live_sessions"("project_run_id", "purpose") WHERE (mentor_assignment_id IS NOT NULL AND outcome IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "live_sessions_one_first_call_key" ON "live_sessions"("project_run_id", "purpose") WHERE (mentor_assignment_id IS NOT NULL AND replaces_session_id IS NULL);

-- AddForeignKey
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_project_run_id_mentor_assignment_id_fkey" FOREIGN KEY ("project_run_id", "mentor_assignment_id") REFERENCES "mentor_assignments"("project_run_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_outcome_by_id_fkey" FOREIGN KEY ("outcome_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_project_run_id_purpose_replaces_session_id_fkey" FOREIGN KEY ("project_run_id", "purpose", "replaces_session_id") REFERENCES "live_sessions"("project_run_id", "purpose", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ═════════════════════════════════════════════════════════════════════════════
-- Hand-written invariants
-- ═════════════════════════════════════════════════════════════════════════════

-- The new purpose is compared as text: Postgres refuses a new enum value in the transaction that adds it.
ALTER TABLE "live_sessions" DROP CONSTRAINT "live_sessions_target_matches_purpose";
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_target_matches_purpose" CHECK (
  ("purpose" = 'COHORT_CLASS'      AND "cohort_id" IS NOT NULL AND "course_id" IS NOT NULL AND num_nonnulls("project_run_id", "program_group_id") = 0) OR
  ("purpose"::text IN ('MENTOR_CHECKPOINT', 'DEFENSE', 'KICKOFF')
                                   AND "project_run_id" IS NOT NULL AND num_nonnulls("course_id", "cohort_id", "program_group_id") = 0) OR
  ("purpose" = 'PROGRAM_SESSION'   AND "program_group_id" IS NOT NULL AND num_nonnulls("course_id", "cohort_id", "project_run_id") = 0)
);
-- A call can be planned before its mentor has a link, and an old link can be blanked.
ALTER TABLE "live_sessions" DROP CONSTRAINT "live_sessions_join_link";
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_join_link" CHECK (
  ("join_url" IS NULL OR "join_url" ~* '^https?://') AND
  ("provider" <> 'EXTERNAL_LINK' OR "join_url" IS NOT NULL OR "mentor_assignment_id" IS NOT NULL)
);

-- Kickoffs and defenses are calls with a mentor, and nothing else is.
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_call_has_mentor" CHECK (
  ("purpose"::text IN ('KICKOFF', 'DEFENSE')) = ("mentor_assignment_id" IS NOT NULL) AND
  ("mentor_assignment_id" IS NOT NULL OR num_nonnulls("outcome", "outcome_at", "outcome_by_id", "replaces_session_id") = 0)
);
-- What became of a call has its time and its person. Only one that ended with its project can have no person: a refund or
-- the end of a licence is nobody's click.
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_call_outcome_complete" CHECK (
  ("outcome" IS NULL) = ("outcome_at" IS NULL) AND
  ("outcome_by_id" IS NULL OR "outcome" IS NOT NULL) AND
  ("outcome_by_id" IS NOT NULL OR "outcome" IS NULL OR "outcome" = 'CANCELLED') AND
  "replaces_session_id" IS DISTINCT FROM "id"
);
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_call_status_matches_outcome" CHECK (
  "mentor_assignment_id" IS NULL OR
  "status" = CASE WHEN "outcome" IS NULL THEN 'SCHEDULED'::"LiveSessionStatus"
                  WHEN "outcome" = 'HELD' THEN 'ENDED'::"LiveSessionStatus"
                  ELSE 'CANCELLED'::"LiveSessionStatus" END
);

-- A call never moves to another time, mentor or project, and none is deleted. Once it has an outcome only a report can still
-- be corrected into another report, not one that a review was decided on, and its link can only be blanked.
CREATE FUNCTION live_sessions_call_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'DELETE of a call is not allowed' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (NEW."purpose", NEW."organization_id", NEW."project_run_id", NEW."mentor_assignment_id", NEW."host_id",
      NEW."scheduled_start_at", NEW."scheduled_end_at", NEW."replaces_session_id") IS DISTINCT FROM
     (OLD."purpose", OLD."organization_id", OLD."project_run_id", OLD."mentor_assignment_id", OLD."host_id",
      OLD."scheduled_start_at", OLD."scheduled_end_at", OLD."replaces_session_id") THEN
    RAISE EXCEPTION 'a call does not move: plan a new one' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."outcome" IS NOT NULL THEN
    IF NEW."outcome" IS DISTINCT FROM OLD."outcome" AND (
      NEW."outcome" IS NULL OR OLD."outcome" IN ('MOVED', 'CANCELLED') OR NEW."outcome" IN ('MOVED', 'CANCELLED')
    ) THEN
      RAISE EXCEPTION 'what became of a call is final' USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW."outcome" <> 'HELD' AND EXISTS (
      SELECT 1 FROM "project_reviews" r WHERE r."live_session_id" = OLD."id" AND r."status" = 'COMPLETED'
    ) THEN
      RAISE EXCEPTION 'a call that was decided on was held' USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW."join_url" IS NOT NULL AND NEW."join_url" IS DISTINCT FROM OLD."join_url" THEN
      RAISE EXCEPTION 'the link of a past call can only be blanked' USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "live_sessions_call_guard" BEFORE UPDATE OR DELETE ON "live_sessions"
  FOR EACH ROW WHEN (OLD."mentor_assignment_id" IS NOT NULL) EXECUTE FUNCTION live_sessions_call_guard();

-- Close the new function to Supabase's Data API.
REVOKE EXECUTE ON FUNCTION live_sessions_call_guard() FROM PUBLIC;
DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.live_sessions_call_guard() FROM %I', role_name);
    END IF;
  END LOOP;
END $$;
