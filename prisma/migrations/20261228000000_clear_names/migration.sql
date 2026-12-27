-- The database takes the words people read on the screens (issue #113, step 3). Every statement but the last renames something,
-- so no row, rule or index is rebuilt. Keys, indexes, CHECKs and the WHEN of a trigger follow a renamed table, column or
-- value by themselves. The body of a plpgsql function does not.
-- `prisma migrate diff` cannot see a rename: the names Prisma derives were taken from its output before and after.

-- The types and values
ALTER TYPE "ProjectInstanceStatus" RENAME TO "ProjectRunStatus";
ALTER TYPE "ProjectInstanceSource" RENAME TO "ProjectRunSource";
ALTER TYPE "MilestoneSubmissionStatus" RENAME TO "StepSubmissionStatus";
ALTER TYPE "CatalogVisibility" RENAME VALUE 'TENANT_ONLY' TO 'STUDIO_PAGE_ONLY';
ALTER TYPE "OrgType" RENAME VALUE 'CREATOR' TO 'STUDIO';
ALTER TYPE "OrgType" RENAME VALUE 'ENTERPRISE' TO 'COMPANY';
ALTER TYPE "OrgType" RENAME VALUE 'UNIVERSITY' TO 'COLLEGE';
ALTER TYPE "ThreadScopeType" RENAME VALUE 'PROJECT_INSTANCE' TO 'PROJECT_RUN';

-- The tables
ALTER TABLE "milestones" RENAME TO "project_steps";
ALTER TABLE "project_instances" RENAME TO "project_runs";
ALTER TABLE "milestone_submissions" RENAME TO "step_submissions";
ALTER TABLE "program_cohorts" RENAME TO "program_groups";
ALTER TABLE "org_licenses" RENAME TO "licenses";
ALTER TABLE "license_consumptions" RENAME TO "pool_redemptions";

-- The columns
ALTER TABLE "categories" RENAME COLUMN "sort" TO "position";
ALTER TABLE "enrollments" RENAME COLUMN "organization_id" TO "seller_organization_id";
ALTER TABLE "enrollment_grants" RENAME COLUMN "org_license_id" TO "license_id";
ALTER TABLE "live_sessions" RENAME COLUMN "project_instance_id" TO "project_run_id";
ALTER TABLE "live_sessions" RENAME COLUMN "program_cohort_id" TO "program_group_id";
ALTER TABLE "live_sessions" RENAME COLUMN "host_user_id" TO "host_id";
ALTER TABLE "submission_files" RENAME COLUMN "milestone_submission_id" TO "step_submission_id";
ALTER TABLE "project_runs" RENAME COLUMN "organization_id" TO "seller_organization_id";
ALTER TABLE "project_runs" RENAME COLUMN "org_license_id" TO "license_id";
ALTER TABLE "mentor_assignments" RENAME COLUMN "project_instance_id" TO "project_run_id";
ALTER TABLE "step_submissions" RENAME COLUMN "project_instance_id" TO "project_run_id";
ALTER TABLE "step_submissions" RENAME COLUMN "milestone_id" TO "project_step_id";
ALTER TABLE "project_reviews" RENAME COLUMN "project_instance_id" TO "project_run_id";
ALTER TABLE "project_reviews" RENAME COLUMN "milestone_submission_id" TO "step_submission_id";
ALTER TABLE "project_reviews" RENAME COLUMN "turnaround_target_at" TO "due_at";
ALTER TABLE "mentor_profiles" RENAME COLUMN "max_active_instances" TO "max_active_runs";
ALTER TABLE "order_items" RENAME COLUMN "title_snapshot" TO "title";
ALTER TABLE "order_items" RENAME COLUMN "commission_bps_snapshot" TO "commission_bps";
ALTER TABLE "payments" RENAME COLUMN "org_license_id" TO "license_id";
ALTER TABLE "subscription_plans" RENAME COLUMN "sort" TO "position";
ALTER TABLE "invoices" RENAME COLUMN "org_license_id" TO "license_id";
ALTER TABLE "proformas" RENAME COLUMN "org_license_id" TO "license_id";
ALTER TABLE "ledger_transactions" RENAME COLUMN "project_instance_id" TO "project_run_id";
ALTER TABLE "ledger_transactions" RENAME COLUMN "license_consumption_id" TO "pool_redemption_id";
ALTER TABLE "pool_redemptions" RENAME COLUMN "project_instance_id" TO "project_run_id";
ALTER TABLE "program_enrollments" RENAME COLUMN "program_cohort_id" TO "program_group_id";
ALTER TABLE "report_exports" RENAME COLUMN "program_cohort_id" TO "program_group_id";
ALTER TABLE "credentials" RENAME COLUMN "project_instance_id" TO "project_run_id";
ALTER TABLE "discussion_threads" RENAME COLUMN "project_instance_id" TO "project_run_id";
ALTER TABLE "audit_logs" RENAME COLUMN "actor_user_id" TO "actor_id";

-- Primary and foreign keys
ALTER TABLE "project_steps" RENAME CONSTRAINT "milestones_pkey" TO "project_steps_pkey";
ALTER TABLE "project_runs" RENAME CONSTRAINT "project_instances_pkey" TO "project_runs_pkey";
ALTER TABLE "step_submissions" RENAME CONSTRAINT "milestone_submissions_pkey" TO "step_submissions_pkey";
ALTER TABLE "program_groups" RENAME CONSTRAINT "program_cohorts_pkey" TO "program_groups_pkey";
ALTER TABLE "licenses" RENAME CONSTRAINT "org_licenses_pkey" TO "licenses_pkey";
ALTER TABLE "pool_redemptions" RENAME CONSTRAINT "license_consumptions_pkey" TO "pool_redemptions_pkey";
ALTER TABLE "enrollments" RENAME CONSTRAINT "enrollments_organization_id_fkey" TO "enrollments_seller_organization_id_fkey";
ALTER TABLE "enrollments" RENAME CONSTRAINT "enrollments_organization_id_course_id_fkey" TO "enrollments_seller_organization_id_course_id_fkey";
ALTER TABLE "enrollment_grants" RENAME CONSTRAINT "enrollment_grants_org_license_id_fkey" TO "enrollment_grants_license_id_fkey";
ALTER TABLE "live_sessions" RENAME CONSTRAINT "live_sessions_organization_id_project_instance_id_fkey" TO "live_sessions_organization_id_project_run_id_fkey";
ALTER TABLE "live_sessions" RENAME CONSTRAINT "live_sessions_organization_id_program_cohort_id_fkey" TO "live_sessions_organization_id_program_group_id_fkey";
ALTER TABLE "live_sessions" RENAME CONSTRAINT "live_sessions_host_user_id_fkey" TO "live_sessions_host_id_fkey";
ALTER TABLE "submission_files" RENAME CONSTRAINT "submission_files_milestone_submission_id_fkey" TO "submission_files_step_submission_id_fkey";
ALTER TABLE "project_steps" RENAME CONSTRAINT "milestones_organization_id_fkey" TO "project_steps_organization_id_fkey";
ALTER TABLE "project_steps" RENAME CONSTRAINT "milestones_organization_id_project_id_fkey" TO "project_steps_organization_id_project_id_fkey";
ALTER TABLE "project_runs" RENAME CONSTRAINT "project_instances_organization_id_fkey" TO "project_runs_seller_organization_id_fkey";
ALTER TABLE "project_runs" RENAME CONSTRAINT "project_instances_organization_id_project_id_fkey" TO "project_runs_seller_organization_id_project_id_fkey";
ALTER TABLE "project_runs" RENAME CONSTRAINT "project_instances_user_id_fkey" TO "project_runs_user_id_fkey";
ALTER TABLE "project_runs" RENAME CONSTRAINT "project_instances_order_item_id_fkey" TO "project_runs_order_item_id_fkey";
ALTER TABLE "project_runs" RENAME CONSTRAINT "project_instances_subscription_credit_id_fkey" TO "project_runs_subscription_credit_id_fkey";
ALTER TABLE "project_runs" RENAME CONSTRAINT "project_instances_org_license_id_fkey" TO "project_runs_license_id_fkey";
ALTER TABLE "project_runs" RENAME CONSTRAINT "project_instances_program_enrollment_id_fkey" TO "project_runs_program_enrollment_id_fkey";
ALTER TABLE "project_runs" RENAME CONSTRAINT "project_instances_rubric_id_fkey" TO "project_runs_rubric_id_fkey";
ALTER TABLE "mentor_assignments" RENAME CONSTRAINT "mentor_assignments_project_instance_id_fkey" TO "mentor_assignments_project_run_id_fkey";
ALTER TABLE "step_submissions" RENAME CONSTRAINT "milestone_submissions_project_id_project_instance_id_fkey" TO "step_submissions_project_id_project_run_id_fkey";
ALTER TABLE "step_submissions" RENAME CONSTRAINT "milestone_submissions_project_id_milestone_id_fkey" TO "step_submissions_project_id_project_step_id_fkey";
ALTER TABLE "project_reviews" RENAME CONSTRAINT "project_reviews_project_instance_id_fkey" TO "project_reviews_project_run_id_fkey";
ALTER TABLE "project_reviews" RENAME CONSTRAINT "project_reviews_project_instance_id_milestone_submission_i_fkey" TO "project_reviews_project_run_id_step_submission_id_fkey";
ALTER TABLE "project_reviews" RENAME CONSTRAINT "project_reviews_project_instance_id_mentor_assignment_id_fkey" TO "project_reviews_project_run_id_mentor_assignment_id_fkey";
ALTER TABLE "project_reviews" RENAME CONSTRAINT "project_reviews_project_instance_id_live_session_id_fkey" TO "project_reviews_project_run_id_live_session_id_fkey";
ALTER TABLE "project_reviews" RENAME CONSTRAINT "project_reviews_project_instance_id_kind_supersedes_review_fkey" TO "project_reviews_project_run_id_kind_supersedes_review_id_fkey";
ALTER TABLE "project_reviews" RENAME CONSTRAINT "project_reviews_project_instance_id_kind_second_mark_of_id_fkey" TO "project_reviews_project_run_id_kind_second_mark_of_id_fkey";
ALTER TABLE "payments" RENAME CONSTRAINT "payments_org_license_id_fkey" TO "payments_license_id_fkey";
ALTER TABLE "invoices" RENAME CONSTRAINT "invoices_org_license_id_fkey" TO "invoices_license_id_fkey";
ALTER TABLE "proformas" RENAME CONSTRAINT "proformas_organization_id_org_license_id_fkey" TO "proformas_organization_id_license_id_fkey";
ALTER TABLE "ledger_transactions" RENAME CONSTRAINT "ledger_transactions_project_instance_id_fkey" TO "ledger_transactions_project_run_id_fkey";
ALTER TABLE "ledger_transactions" RENAME CONSTRAINT "ledger_transactions_license_consumption_id_fkey" TO "ledger_transactions_pool_redemption_id_fkey";
ALTER TABLE "program_groups" RENAME CONSTRAINT "program_cohorts_organization_id_fkey" TO "program_groups_organization_id_fkey";
ALTER TABLE "program_groups" RENAME CONSTRAINT "program_cohorts_organization_id_program_id_fkey" TO "program_groups_organization_id_program_id_fkey";
ALTER TABLE "licenses" RENAME CONSTRAINT "org_licenses_organization_id_fkey" TO "licenses_organization_id_fkey";
ALTER TABLE "licenses" RENAME CONSTRAINT "org_licenses_organization_id_program_id_fkey" TO "licenses_organization_id_program_id_fkey";
ALTER TABLE "pool_redemptions" RENAME CONSTRAINT "license_consumptions_organization_id_fkey" TO "pool_redemptions_organization_id_fkey";
ALTER TABLE "pool_redemptions" RENAME CONSTRAINT "license_consumptions_organization_id_license_id_fkey" TO "pool_redemptions_organization_id_license_id_fkey";
ALTER TABLE "pool_redemptions" RENAME CONSTRAINT "license_consumptions_user_id_fkey" TO "pool_redemptions_user_id_fkey";
ALTER TABLE "pool_redemptions" RENAME CONSTRAINT "license_consumptions_course_id_fkey" TO "pool_redemptions_course_id_fkey";
ALTER TABLE "pool_redemptions" RENAME CONSTRAINT "license_consumptions_project_id_fkey" TO "pool_redemptions_project_id_fkey";
ALTER TABLE "pool_redemptions" RENAME CONSTRAINT "license_consumptions_enrollment_id_fkey" TO "pool_redemptions_enrollment_id_fkey";
ALTER TABLE "pool_redemptions" RENAME CONSTRAINT "license_consumptions_project_instance_id_fkey" TO "pool_redemptions_project_run_id_fkey";
ALTER TABLE "program_enrollments" RENAME CONSTRAINT "program_enrollments_organization_id_program_cohort_id_fkey" TO "program_enrollments_organization_id_program_group_id_fkey";
ALTER TABLE "report_exports" RENAME CONSTRAINT "report_exports_program_cohort_id_fkey" TO "report_exports_program_group_id_fkey";
ALTER TABLE "credentials" RENAME CONSTRAINT "credentials_user_id_project_instance_id_fkey" TO "credentials_user_id_project_run_id_fkey";
ALTER TABLE "discussion_threads" RENAME CONSTRAINT "discussion_threads_project_instance_id_fkey" TO "discussion_threads_project_run_id_fkey";
ALTER TABLE "audit_logs" RENAME CONSTRAINT "audit_logs_actor_user_id_fkey" TO "audit_logs_actor_id_fkey";

-- Indexes
ALTER INDEX "enrollments_organization_id_course_id_idx" RENAME TO "enrollments_seller_organization_id_course_id_idx";
ALTER INDEX "enrollment_grants_org_license_id_idx" RENAME TO "enrollment_grants_license_id_idx";
ALTER INDEX "live_sessions_project_instance_id_idx" RENAME TO "live_sessions_project_run_id_idx";
ALTER INDEX "live_sessions_program_cohort_id_idx" RENAME TO "live_sessions_program_group_id_idx";
ALTER INDEX "live_sessions_host_user_id_idx" RENAME TO "live_sessions_host_id_idx";
ALTER INDEX "live_sessions_project_instance_id_id_key" RENAME TO "live_sessions_project_run_id_id_key";
ALTER INDEX "submission_files_milestone_submission_id_idx" RENAME TO "submission_files_step_submission_id_idx";
ALTER INDEX "milestones_project_id_position_idx" RENAME TO "project_steps_project_id_position_idx";
ALTER INDEX "milestones_project_id_id_key" RENAME TO "project_steps_project_id_id_key";
ALTER INDEX "project_instances_project_id_status_idx" RENAME TO "project_runs_project_id_status_idx";
ALTER INDEX "project_instances_user_id_status_idx" RENAME TO "project_runs_user_id_status_idx";
ALTER INDEX "project_instances_status_due_at_idx" RENAME TO "project_runs_status_due_at_idx";
ALTER INDEX "project_instances_org_license_id_idx" RENAME TO "project_runs_license_id_idx";
ALTER INDEX "project_instances_subscription_credit_id_idx" RENAME TO "project_runs_subscription_credit_id_idx";
ALTER INDEX "project_instances_program_enrollment_id_idx" RENAME TO "project_runs_program_enrollment_id_idx";
ALTER INDEX "project_instances_one_per_order_item_key" RENAME TO "project_runs_one_per_order_item_key";
ALTER INDEX "project_instances_one_per_program_project_key" RENAME TO "project_runs_one_per_program_project_key";
ALTER INDEX "project_instances_organization_id_id_key" RENAME TO "project_runs_seller_organization_id_id_key";
ALTER INDEX "project_instances_project_id_id_key" RENAME TO "project_runs_project_id_id_key";
ALTER INDEX "project_instances_user_id_id_key" RENAME TO "project_runs_user_id_id_key";
ALTER INDEX "mentor_assignments_project_instance_id_idx" RENAME TO "mentor_assignments_project_run_id_idx";
ALTER INDEX "mentor_assignments_project_instance_id_id_key" RENAME TO "mentor_assignments_project_run_id_id_key";
ALTER INDEX "milestone_submissions_status_idx" RENAME TO "step_submissions_status_idx";
ALTER INDEX "milestone_submissions_milestone_id_idx" RENAME TO "step_submissions_project_step_id_idx";
ALTER INDEX "milestone_submissions_project_instance_id_milestone_id_atte_key" RENAME TO "step_submissions_project_run_id_project_step_id_attempt_no_key";
ALTER INDEX "milestone_submissions_project_instance_id_id_key" RENAME TO "step_submissions_project_run_id_id_key";
ALTER INDEX "project_reviews_project_instance_id_kind_idx" RENAME TO "project_reviews_project_run_id_kind_idx";
ALTER INDEX "project_reviews_status_turnaround_target_at_idx" RENAME TO "project_reviews_status_due_at_idx";
ALTER INDEX "project_reviews_milestone_submission_id_idx" RENAME TO "project_reviews_step_submission_id_idx";
ALTER INDEX "project_reviews_project_instance_id_kind_id_key" RENAME TO "project_reviews_project_run_id_kind_id_key";
ALTER INDEX "payments_org_license_id_idx" RENAME TO "payments_license_id_idx";
ALTER INDEX "invoices_org_license_id_idx" RENAME TO "invoices_license_id_idx";
ALTER INDEX "proformas_organization_id_org_license_id_idx" RENAME TO "proformas_organization_id_license_id_idx";
ALTER INDEX "ledger_transactions_license_consumption_id_key" RENAME TO "ledger_transactions_pool_redemption_id_key";
ALTER INDEX "ledger_transactions_project_instance_id_idx" RENAME TO "ledger_transactions_project_run_id_idx";
ALTER INDEX "program_cohorts_program_id_status_idx" RENAME TO "program_groups_program_id_status_idx";
ALTER INDEX "program_cohorts_organization_id_id_key" RENAME TO "program_groups_organization_id_id_key";
ALTER INDEX "org_licenses_organization_id_status_idx" RENAME TO "licenses_organization_id_status_idx";
ALTER INDEX "org_licenses_organization_id_program_id_idx" RENAME TO "licenses_organization_id_program_id_idx";
ALTER INDEX "org_licenses_organization_id_id_key" RENAME TO "licenses_organization_id_id_key";
ALTER INDEX "org_licenses_one_running_trial_key" RENAME TO "licenses_one_running_trial_key";
ALTER INDEX "license_consumptions_license_id_created_at_idx" RENAME TO "pool_redemptions_license_id_created_at_idx";
ALTER INDEX "license_consumptions_user_id_idx" RENAME TO "pool_redemptions_user_id_idx";
ALTER INDEX "license_consumptions_enrollment_id_idx" RENAME TO "pool_redemptions_enrollment_id_idx";
ALTER INDEX "license_consumptions_project_instance_id_idx" RENAME TO "pool_redemptions_project_run_id_idx";
ALTER INDEX "license_consumptions_license_id_user_id_course_id_key" RENAME TO "pool_redemptions_license_id_user_id_course_id_key";
ALTER INDEX "license_consumptions_license_id_user_id_project_id_key" RENAME TO "pool_redemptions_license_id_user_id_project_id_key";
ALTER INDEX "program_enrollments_program_cohort_id_user_id_key" RENAME TO "program_enrollments_program_group_id_user_id_key";
ALTER INDEX "credentials_project_instance_id_idx" RENAME TO "credentials_project_run_id_idx";
ALTER INDEX "credentials_one_per_project_instance_key" RENAME TO "credentials_one_per_project_run_key";
ALTER INDEX "discussion_threads_project_instance_id_idx" RENAME TO "discussion_threads_project_run_id_idx";
ALTER INDEX "audit_logs_actor_user_id_created_at_idx" RENAME TO "audit_logs_actor_id_created_at_idx";

-- Rules written by hand, whose names Prisma does not know
ALTER TABLE "pool_redemptions" RENAME CONSTRAINT "license_consumptions_target_matches_item_type" TO "pool_redemptions_target_matches_item_type";
ALTER TABLE "project_runs" RENAME CONSTRAINT "project_instances_reference_matches_source" TO "project_runs_reference_matches_source";
ALTER TABLE "pool_redemptions" RENAME CONSTRAINT "license_consumptions_amount_positive" TO "pool_redemptions_amount_positive";
ALTER TABLE "licenses" RENAME CONSTRAINT "org_licenses_values_valid" TO "licenses_values_valid";
ALTER TABLE "project_runs" RENAME CONSTRAINT "project_instances_score_bps_range" TO "project_runs_score_bps_range";
ALTER TABLE "project_steps" RENAME CONSTRAINT "milestones_version_positive" TO "project_steps_version_positive";
ALTER TABLE "project_runs" RENAME CONSTRAINT "project_instances_reviews_range" TO "project_runs_reviews_range";
ALTER TABLE "project_runs" RENAME CONSTRAINT "project_instances_kickoff_outcome_has_time" TO "project_runs_kickoff_outcome_has_time";
ALTER TABLE "licenses" RENAME CONSTRAINT "org_licenses_trial_is_free" TO "licenses_trial_is_free";
ALTER TABLE "licenses" RENAME CONSTRAINT "org_licenses_shape_matches_kind" TO "licenses_shape_matches_kind";
ALTER TABLE "licenses" RENAME CONSTRAINT "org_licenses_active_has_time" TO "licenses_active_has_time";
ALTER TRIGGER "project_instances_terms_immutable" ON "project_runs" RENAME TO "project_runs_terms_immutable";

-- The one function that names a renamed column. Nothing else in it changes since 20261227233000.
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
    SELECT p."order_id", p."subscription_id", p."license_id" INTO paid_for FROM "payments" p WHERE p."id" = NEW."payment_id";
    IF (NEW."order_id", NEW."subscription_id", NEW."license_id")
       IS DISTINCT FROM (paid_for."order_id", paid_for."subscription_id", paid_for."license_id") THEN
      RAISE EXCEPTION 'invoice % is not for what its payment paid', NEW."number" USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
