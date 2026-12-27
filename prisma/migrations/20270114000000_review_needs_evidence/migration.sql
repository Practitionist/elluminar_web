-- A completed step review or final marking says which hand-ins it looked at (`reviewed_submissions`), whenever there was
-- one to look at. Rows from before are left as they are.
--
-- A final marking can be a FAIL of a project in which nothing was handed in, or only steps that the student checks alone.
-- It then has nothing to name, as in `stepsToMark` (src/lib/learning/review-rounds.ts).
CREATE FUNCTION project_reviews_need_evidence() RETURNS trigger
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
  RETURN NEW;
END $$;
-- After `project_reviews_guard`, by its name.
CREATE TRIGGER "project_reviews_need_evidence" BEFORE INSERT OR UPDATE ON "project_reviews" FOR EACH ROW
  WHEN (NEW."status" = 'COMPLETED') EXECUTE FUNCTION project_reviews_need_evidence();

-- Close the new function to Supabase's Data API.
REVOKE EXECUTE ON FUNCTION project_reviews_need_evidence() FROM PUBLIC;
DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.project_reviews_need_evidence() FROM %I', role_name);
    END IF;
  END LOOP;
END $$;
