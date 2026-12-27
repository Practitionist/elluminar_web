-- The database takes the words people read on the screens (issue #113, step 3). Every statement renames something, so
-- no row, rule or index is rebuilt. Keys, indexes, CHECKs and the WHEN of a trigger follow a renamed table, column or
-- value by themselves. The body of a plpgsql function does not.
-- `prisma migrate diff` cannot see a rename: the names Prisma derives were taken from its output before and after.

-- The types and values
ALTER TYPE "ProjectInstanceStatus" RENAME TO "ProjectRunStatus";
ALTER TYPE "ProjectInstanceSource" RENAME TO "ProjectRunSource";
ALTER TYPE "MilestoneSubmissionStatus" RENAME TO "StepSubmissionStatus";
ALTER TYPE "OrgType" RENAME VALUE 'CREATOR' TO 'STUDIO';
ALTER TYPE "OrgType" RENAME VALUE 'ENTERPRISE' TO 'COMPANY';
ALTER TYPE "OrgType" RENAME VALUE 'UNIVERSITY' TO 'COLLEGE';
ALTER TYPE "ThreadScopeType" RENAME VALUE 'PROJECT_INSTANCE' TO 'PROJECT_RUN';

-- The tables
ALTER TABLE "milestones" RENAME TO "project_steps";
ALTER TABLE "project_instances" RENAME TO "project_runs";
ALTER TABLE "milestone_submissions" RENAME TO "step_submissions";

-- The columns
ALTER TABLE "live_sessions" RENAME COLUMN "project_instance_id" TO "project_run_id";
ALTER TABLE "submission_files" RENAME COLUMN "milestone_submission_id" TO "step_submission_id";
ALTER TABLE "mentor_assignments" RENAME COLUMN "project_instance_id" TO "project_run_id";
ALTER TABLE "step_submissions" RENAME COLUMN "project_instance_id" TO "project_run_id";
ALTER TABLE "step_submissions" RENAME COLUMN "milestone_id" TO "project_step_id";
ALTER TABLE "project_reviews" RENAME COLUMN "project_instance_id" TO "project_run_id";
ALTER TABLE "project_reviews" RENAME COLUMN "milestone_submission_id" TO "step_submission_id";
ALTER TABLE "mentor_profiles" RENAME COLUMN "max_active_instances" TO "max_active_runs";
ALTER TABLE "ledger_transactions" RENAME COLUMN "project_instance_id" TO "project_run_id";
ALTER TABLE "license_consumptions" RENAME COLUMN "project_instance_id" TO "project_run_id";
ALTER TABLE "credentials" RENAME COLUMN "project_instance_id" TO "project_run_id";
ALTER TABLE "discussion_threads" RENAME COLUMN "project_instance_id" TO "project_run_id";

-- Primary and foreign keys
ALTER TABLE "project_steps" RENAME CONSTRAINT "milestones_pkey" TO "project_steps_pkey";
ALTER TABLE "project_runs" RENAME CONSTRAINT "project_instances_pkey" TO "project_runs_pkey";
ALTER TABLE "step_submissions" RENAME CONSTRAINT "milestone_submissions_pkey" TO "step_submissions_pkey";
ALTER TABLE "live_sessions" RENAME CONSTRAINT "live_sessions_organization_id_project_instance_id_fkey" TO "live_sessions_organization_id_project_run_id_fkey";
ALTER TABLE "submission_files" RENAME CONSTRAINT "submission_files_milestone_submission_id_fkey" TO "submission_files_step_submission_id_fkey";
ALTER TABLE "project_steps" RENAME CONSTRAINT "milestones_organization_id_fkey" TO "project_steps_organization_id_fkey";
ALTER TABLE "project_steps" RENAME CONSTRAINT "milestones_organization_id_project_id_fkey" TO "project_steps_organization_id_project_id_fkey";
ALTER TABLE "project_runs" RENAME CONSTRAINT "project_instances_organization_id_fkey" TO "project_runs_organization_id_fkey";
ALTER TABLE "project_runs" RENAME CONSTRAINT "project_instances_organization_id_project_id_fkey" TO "project_runs_organization_id_project_id_fkey";
ALTER TABLE "project_runs" RENAME CONSTRAINT "project_instances_user_id_fkey" TO "project_runs_user_id_fkey";
ALTER TABLE "project_runs" RENAME CONSTRAINT "project_instances_order_item_id_fkey" TO "project_runs_order_item_id_fkey";
ALTER TABLE "project_runs" RENAME CONSTRAINT "project_instances_subscription_credit_id_fkey" TO "project_runs_subscription_credit_id_fkey";
ALTER TABLE "project_runs" RENAME CONSTRAINT "project_instances_org_license_id_fkey" TO "project_runs_org_license_id_fkey";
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
ALTER TABLE "ledger_transactions" RENAME CONSTRAINT "ledger_transactions_project_instance_id_fkey" TO "ledger_transactions_project_run_id_fkey";
ALTER TABLE "license_consumptions" RENAME CONSTRAINT "license_consumptions_project_instance_id_fkey" TO "license_consumptions_project_run_id_fkey";
ALTER TABLE "credentials" RENAME CONSTRAINT "credentials_user_id_project_instance_id_fkey" TO "credentials_user_id_project_run_id_fkey";
ALTER TABLE "discussion_threads" RENAME CONSTRAINT "discussion_threads_project_instance_id_fkey" TO "discussion_threads_project_run_id_fkey";

-- Indexes
ALTER INDEX "live_sessions_project_instance_id_idx" RENAME TO "live_sessions_project_run_id_idx";
ALTER INDEX "live_sessions_project_instance_id_id_key" RENAME TO "live_sessions_project_run_id_id_key";
ALTER INDEX "submission_files_milestone_submission_id_idx" RENAME TO "submission_files_step_submission_id_idx";
ALTER INDEX "milestones_project_id_position_idx" RENAME TO "project_steps_project_id_position_idx";
ALTER INDEX "milestones_project_id_id_key" RENAME TO "project_steps_project_id_id_key";
ALTER INDEX "project_instances_project_id_status_idx" RENAME TO "project_runs_project_id_status_idx";
ALTER INDEX "project_instances_user_id_status_idx" RENAME TO "project_runs_user_id_status_idx";
ALTER INDEX "project_instances_status_due_at_idx" RENAME TO "project_runs_status_due_at_idx";
ALTER INDEX "project_instances_org_license_id_idx" RENAME TO "project_runs_org_license_id_idx";
ALTER INDEX "project_instances_subscription_credit_id_idx" RENAME TO "project_runs_subscription_credit_id_idx";
ALTER INDEX "project_instances_program_enrollment_id_idx" RENAME TO "project_runs_program_enrollment_id_idx";
ALTER INDEX "project_instances_one_per_order_item_key" RENAME TO "project_runs_one_per_order_item_key";
ALTER INDEX "project_instances_one_per_program_project_key" RENAME TO "project_runs_one_per_program_project_key";
ALTER INDEX "project_instances_organization_id_id_key" RENAME TO "project_runs_organization_id_id_key";
ALTER INDEX "project_instances_project_id_id_key" RENAME TO "project_runs_project_id_id_key";
ALTER INDEX "project_instances_user_id_id_key" RENAME TO "project_runs_user_id_id_key";
ALTER INDEX "mentor_assignments_project_instance_id_idx" RENAME TO "mentor_assignments_project_run_id_idx";
ALTER INDEX "mentor_assignments_project_instance_id_id_key" RENAME TO "mentor_assignments_project_run_id_id_key";
ALTER INDEX "milestone_submissions_status_idx" RENAME TO "step_submissions_status_idx";
ALTER INDEX "milestone_submissions_milestone_id_idx" RENAME TO "step_submissions_project_step_id_idx";
ALTER INDEX "milestone_submissions_project_instance_id_milestone_id_atte_key" RENAME TO "step_submissions_project_run_id_project_step_id_attempt_no_key";
ALTER INDEX "milestone_submissions_project_instance_id_id_key" RENAME TO "step_submissions_project_run_id_id_key";
ALTER INDEX "project_reviews_project_instance_id_kind_idx" RENAME TO "project_reviews_project_run_id_kind_idx";
ALTER INDEX "project_reviews_milestone_submission_id_idx" RENAME TO "project_reviews_step_submission_id_idx";
ALTER INDEX "project_reviews_project_instance_id_kind_id_key" RENAME TO "project_reviews_project_run_id_kind_id_key";
ALTER INDEX "ledger_transactions_project_instance_id_idx" RENAME TO "ledger_transactions_project_run_id_idx";
ALTER INDEX "license_consumptions_project_instance_id_idx" RENAME TO "license_consumptions_project_run_id_idx";
ALTER INDEX "credentials_project_instance_id_idx" RENAME TO "credentials_project_run_id_idx";
ALTER INDEX "credentials_one_per_project_instance_key" RENAME TO "credentials_one_per_project_run_key";
ALTER INDEX "discussion_threads_project_instance_id_idx" RENAME TO "discussion_threads_project_run_id_idx";

-- Rules written by hand, whose names Prisma does not know
ALTER TABLE "project_runs" RENAME CONSTRAINT "project_instances_reference_matches_source" TO "project_runs_reference_matches_source";
ALTER TABLE "project_runs" RENAME CONSTRAINT "project_instances_score_bps_range" TO "project_runs_score_bps_range";
ALTER TABLE "project_steps" RENAME CONSTRAINT "milestones_version_positive" TO "project_steps_version_positive";
ALTER TABLE "project_runs" RENAME CONSTRAINT "project_instances_reviews_range" TO "project_runs_reviews_range";
ALTER TABLE "project_runs" RENAME CONSTRAINT "project_instances_kickoff_outcome_has_time" TO "project_runs_kickoff_outcome_has_time";
ALTER TRIGGER "project_instances_terms_immutable" ON "project_runs" RENAME TO "project_runs_terms_immutable";
