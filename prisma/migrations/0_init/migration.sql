-- 0_init: the whole Elluminar schema as one baseline.
-- Part 1 is generated: prisma migrate diff --from-empty --to-schema prisma/schema.prisma --script
-- Part 2 ("Hand-written invariants") is maintained by hand and must be carried into any regeneration.

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "CommerceItemType" AS ENUM ('COURSE', 'COHORT_SEAT', 'PROJECT', 'PLAN');

-- CreateEnum
CREATE TYPE "BillingInterval" AS ENUM ('MONTHLY', 'ANNUAL');

-- CreateEnum
CREATE TYPE "PublishStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'PUBLISHED', 'UNLISTED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "CatalogVisibility" AS ENUM ('MARKETPLACE', 'TENANT_ONLY', 'PRIVATE');

-- CreateEnum
CREATE TYPE "CourseLevel" AS ENUM ('BEGINNER', 'INTERMEDIATE', 'ADVANCED');

-- CreateEnum
CREATE TYPE "CohortStatus" AS ENUM ('DRAFT', 'OPEN', 'RUNNING', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "MentorLevel" AS ENUM ('ASSOCIATE', 'SENIOR', 'PRINCIPAL');

-- CreateEnum
CREATE TYPE "ProjectTier" AS ENUM ('SPRINT', 'CAPSTONE', 'FLAGSHIP');

-- CreateEnum
CREATE TYPE "ProgramItemType" AS ENUM ('COURSE', 'PROJECT');

-- CreateEnum
CREATE TYPE "PaymentProviderKind" AS ENUM ('RAZORPAY', 'MANUAL', 'FREE');

-- CreateEnum
CREATE TYPE "ProviderMode" AS ENUM ('TEST', 'LIVE');

-- CreateEnum
CREATE TYPE "PlatformRole" AS ENUM ('USER', 'SUPPORT', 'ADMIN');

-- CreateEnum
CREATE TYPE "OrgType" AS ENUM ('CREATOR', 'ENTERPRISE', 'UNIVERSITY');

-- CreateEnum
CREATE TYPE "OrgStatus" AS ENUM ('APPLIED', 'IN_REVIEW', 'APPROVED', 'SUSPENDED', 'CLOSED');

-- CreateEnum
CREATE TYPE "CreatorPlan" AS ENUM ('STANDARD', 'PRO');

-- CreateEnum
CREATE TYPE "SocialLinkKind" AS ENUM ('WEBSITE', 'YOUTUBE', 'LINKEDIN', 'X', 'GITHUB', 'INSTAGRAM');

-- CreateEnum
CREATE TYPE "MemberRole" AS ENUM ('OWNER', 'ADMIN', 'INSTRUCTOR', 'MEMBER');

-- CreateEnum
CREATE TYPE "MemberStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'REMOVED');

-- CreateEnum
CREATE TYPE "InvitationKind" AS ENUM ('ORG_MEMBER');

-- CreateEnum
CREATE TYPE "InvitationStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "CourseKind" AS ENUM ('COURSE', 'MINI');

-- CreateEnum
CREATE TYPE "LessonType" AS ENUM ('VIDEO', 'ARTICLE', 'QUIZ', 'ASSIGNMENT', 'CODE_LAB', 'RESOURCE', 'EMBED');

-- CreateEnum
CREATE TYPE "EnrollmentSource" AS ENUM ('PURCHASE', 'SUBSCRIPTION', 'ORG_LICENSE', 'PROGRAM', 'FREE', 'ADMIN_GRANT');

-- CreateEnum
CREATE TYPE "EnrollmentStatus" AS ENUM ('ACTIVE', 'COMPLETED', 'REVOKED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "ProgressStatus" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETED');

-- CreateEnum
CREATE TYPE "LiveSessionPurpose" AS ENUM ('COHORT_CLASS', 'MENTOR_CHECKPOINT', 'DEFENSE', 'PROGRAM_SESSION');

-- CreateEnum
CREATE TYPE "LiveProvider" AS ENUM ('EXTERNAL_LINK', 'FERMION');

-- CreateEnum
CREATE TYPE "LiveSessionStatus" AS ENUM ('SCHEDULED', 'LIVE', 'ENDED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "QuizShowAnswers" AS ENUM ('NEVER', 'AFTER_ATTEMPT', 'AFTER_ALL_ATTEMPTS', 'AFTER_CLOSE');

-- CreateEnum
CREATE TYPE "QuestionType" AS ENUM ('SINGLE_CHOICE', 'MULTI_CHOICE', 'TRUE_FALSE', 'SHORT_TEXT', 'CODE_OUTPUT');

-- CreateEnum
CREATE TYPE "GradingType" AS ENUM ('MANUAL', 'AUTO');

-- CreateEnum
CREATE TYPE "SubmissionKind" AS ENUM ('TEXT', 'FILE', 'REPO_URL', 'URL');

-- CreateEnum
CREATE TYPE "SubmissionStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'GRADING', 'GRADED', 'RETURNED', 'RESUBMIT_REQUESTED');

-- CreateEnum
CREATE TYPE "ProjectInstanceStatus" AS ENUM ('PENDING_KICKOFF', 'IN_PROGRESS', 'IN_REVIEW', 'CHANGES_REQUESTED', 'DEFENSE_PENDING', 'PASSED', 'FAILED', 'WITHDRAWN', 'REFUNDED');

-- CreateEnum
CREATE TYPE "ProjectInstanceSource" AS ENUM ('PURCHASE', 'SUBSCRIPTION_CREDIT', 'ORG_LICENSE', 'PROGRAM', 'ADMIN_GRANT');

-- CreateEnum
CREATE TYPE "MentorAssignmentRole" AS ENUM ('PRIMARY', 'SECONDARY', 'SHADOW');

-- CreateEnum
CREATE TYPE "MilestoneSubmissionStatus" AS ENUM ('SUBMITTED', 'IN_REVIEW', 'APPROVED', 'CHANGES_REQUESTED');

-- CreateEnum
CREATE TYPE "ProjectReviewKind" AS ENUM ('AI_FIRST_PASS', 'MENTOR_CHECKPOINT', 'MENTOR_FINAL', 'DEFENSE');

-- CreateEnum
CREATE TYPE "ProjectReviewStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'COMPLETED');

-- CreateEnum
CREATE TYPE "ReviewDecision" AS ENUM ('APPROVED', 'CHANGES_REQUESTED', 'REJECTED', 'PASS', 'FAIL');

-- CreateEnum
CREATE TYPE "MentorStatus" AS ENUM ('APPLIED', 'IN_REVIEW', 'ACTIVE', 'PAUSED', 'SUSPENDED', 'EXITED');

-- CreateEnum
CREATE TYPE "CartStatus" AS ENUM ('ACTIVE', 'CONVERTED', 'ABANDONED', 'MERGED');

-- CreateEnum
CREATE TYPE "DiscountType" AS ENUM ('PERCENT', 'FIXED_AMOUNT');

-- CreateEnum
CREATE TYPE "CouponScopeKind" AS ENUM ('ITEM_TYPE', 'COURSE', 'PROJECT', 'PLAN', 'ORGANIZATION');

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('DRAFT', 'PENDING_PAYMENT', 'PAID', 'PARTIALLY_REFUNDED', 'REFUNDED', 'FAILED', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "FulfillmentStatus" AS ENUM ('PENDING', 'FULFILLED', 'REVOKED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CARD', 'UPI', 'NETBANKING', 'EMI', 'WALLET', 'BANK_TRANSFER', 'OTHER');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('CREATED', 'AUTHORIZED', 'CAPTURED', 'FAILED', 'REFUNDED', 'PARTIALLY_REFUNDED');

-- CreateEnum
CREATE TYPE "RefundKind" AS ENUM ('ITEM', 'ORDER', 'PARTIAL');

-- CreateEnum
CREATE TYPE "RefundReason" AS ENUM ('WITHIN_WINDOW', 'PRE_KICKOFF', 'COHORT_CANCELLED', 'GOODWILL', 'DISPUTE', 'FRAUD', 'OTHER');

-- CreateEnum
CREATE TYPE "RefundStatus" AS ENUM ('REQUESTED', 'APPROVED', 'REJECTED', 'PROCESSING', 'PROCESSED', 'FAILED');

-- CreateEnum
CREATE TYPE "PlanAudience" AS ENUM ('LEARNER', 'CREATOR', 'ENTERPRISE');

-- CreateEnum
CREATE TYPE "CohortAccessLevel" AS ENUM ('NONE', 'REPLAY', 'INCLUDED', 'PRIORITY');

-- CreateEnum
CREATE TYPE "PortfolioTier" AS ENUM ('BASIC', 'VERIFIED');

-- CreateEnum
CREATE TYPE "SubscriptionStatus" AS ENUM ('TRIALING', 'ACTIVE', 'PAST_DUE', 'PAUSED', 'CANCELLED', 'EXPIRED', 'INCOMPLETE');

-- CreateEnum
CREATE TYPE "CreditType" AS ENUM ('SPRINT_PROJECT', 'FLAGSHIP_PROJECT');

-- CreateEnum
CREATE TYPE "InvoiceKind" AS ENUM ('TAX_INVOICE', 'CREDIT_NOTE');

-- CreateEnum
CREATE TYPE "LedgerOwnerKind" AS ENUM ('PLATFORM', 'ORGANIZATION', 'MENTOR', 'USER');

-- CreateEnum
CREATE TYPE "LedgerAccountKind" AS ENUM ('GATEWAY_CLEARING', 'PLATFORM_REVENUE', 'TAX_PAYABLE', 'REFUNDS_PAYABLE', 'EARNINGS_PAYABLE', 'CREDIT');

-- CreateEnum
CREATE TYPE "LedgerTransactionKind" AS ENUM ('SALE', 'SUBSCRIPTION_SALE', 'REFUND', 'MENTOR_FEE', 'MENTOR_FEE_REVERSAL', 'PAYOUT', 'PAYOUT_REVERSAL', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "LedgerDirection" AS ENUM ('DEBIT', 'CREDIT');

-- CreateEnum
CREATE TYPE "PayoutStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'PROCESSING', 'PAID', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PayoutMethod" AS ENUM ('BANK_TRANSFER', 'UPI', 'MANUAL', 'RAZORPAYX');

-- CreateEnum
CREATE TYPE "ProgramStatus" AS ENUM ('DRAFT', 'ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "LicenseKind" AS ENUM ('CATALOG', 'PROGRAM', 'CREDIT_POOL');

-- CreateEnum
CREATE TYPE "LicenseStatus" AS ENUM ('DRAFT', 'ACTIVE', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SeatStatus" AS ENUM ('INVITED', 'ACTIVATED', 'REVOKED');

-- CreateEnum
CREATE TYPE "ProgramEnrollmentStatus" AS ENUM ('ENROLLED', 'IN_PROGRESS', 'COMPLETED', 'DROPPED');

-- CreateEnum
CREATE TYPE "ProgramGrade" AS ENUM ('PASS', 'MERIT', 'DISTINCTION');

-- CreateEnum
CREATE TYPE "ReportKind" AS ENUM ('COMPLETION', 'COMPLIANCE', 'SKILL_GAP', 'ENGAGEMENT');

-- CreateEnum
CREATE TYPE "ReportStatus" AS ENUM ('QUEUED', 'RUNNING', 'READY', 'FAILED');

-- CreateEnum
CREATE TYPE "CertificateTemplateKind" AS ENUM ('COURSE', 'PROJECT', 'PROGRAM', 'GENERIC');

-- CreateEnum
CREATE TYPE "CertificateLayout" AS ENUM ('LANDSCAPE_A4', 'PORTRAIT_A4');

-- CreateEnum
CREATE TYPE "CredentialKind" AS ENUM ('COURSE', 'PROJECT', 'PROGRAM');

-- CreateEnum
CREATE TYPE "PortfolioVisibility" AS ENUM ('PUBLIC', 'UNLISTED', 'PRIVATE');

-- CreateEnum
CREATE TYPE "ThreadScopeType" AS ENUM ('COURSE', 'COHORT', 'LESSON', 'PROJECT', 'PROJECT_INSTANCE');

-- CreateEnum
CREATE TYPE "ThreadKind" AS ENUM ('QUESTION', 'DISCUSSION');

-- CreateEnum
CREATE TYPE "ThreadStatus" AS ENUM ('OPEN', 'RESOLVED', 'LOCKED', 'REMOVED');

-- CreateEnum
CREATE TYPE "PostStatus" AS ENUM ('VISIBLE', 'REMOVED', 'FLAGGED');

-- CreateEnum
CREATE TYPE "StorageProvider" AS ENUM ('SUPABASE', 'EXTERNAL_URL');

-- CreateEnum
CREATE TYPE "MediaKind" AS ENUM ('IMAGE', 'DOCUMENT', 'VIDEO_SOURCE', 'ARCHIVE', 'CERT_PDF', 'OTHER');

-- CreateEnum
CREATE TYPE "MediaStatus" AS ENUM ('UPLOADING', 'READY', 'FAILED', 'DELETED');

-- CreateEnum
CREATE TYPE "VideoProvider" AS ENUM ('EXTERNAL', 'FERMION');

-- CreateEnum
CREATE TYPE "VideoStatus" AS ENUM ('UPLOAD_PENDING', 'UPLOADING', 'PROCESSING', 'READY', 'FAILED', 'DELETED');

-- CreateEnum
CREATE TYPE "WebhookProvider" AS ENUM ('RAZORPAY', 'FERMION', 'RESEND');

-- CreateEnum
CREATE TYPE "WebhookStatus" AS ENUM ('RECEIVED', 'PROCESSING', 'PROCESSED', 'FAILED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "NotificationCategory" AS ENUM ('ORDER', 'BILLING', 'REFUND', 'CREDENTIAL', 'PROJECT', 'GRADING', 'MENTOR', 'LIVE', 'DISCUSSION');

-- CreateEnum
CREATE TYPE "ActorKind" AS ENUM ('USER', 'ADMIN', 'SYSTEM', 'WEBHOOK', 'AI');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "email_verified" BOOLEAN NOT NULL DEFAULT false,
    "image" TEXT,
    "role" "PlatformRole" NOT NULL DEFAULT 'USER',
    "banned" BOOLEAN NOT NULL DEFAULT false,
    "ban_reason" TEXT,
    "ban_expires" TIMESTAMPTZ(3),
    "two_factor_enabled" BOOLEAN NOT NULL DEFAULT false,
    "phone" TEXT,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "locale" TEXT NOT NULL DEFAULT 'en',
    "onboarded_at" TIMESTAMPTZ(3),
    "erased_at" TIMESTAMPTZ(3),
    "pseudonymous_id" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "token" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "impersonated_by" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounts" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "account_id" TEXT NOT NULL,
    "provider_id" TEXT NOT NULL,
    "access_token" TEXT,
    "refresh_token" TEXT,
    "id_token" TEXT,
    "access_token_expires_at" TIMESTAMPTZ(3),
    "refresh_token_expires_at" TIMESTAMPTZ(3),
    "scope" TEXT,
    "password" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verifications" (
    "id" UUID NOT NULL,
    "identifier" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "verifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "two_factors" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "secret" TEXT NOT NULL,
    "backup_codes" TEXT NOT NULL,
    "verified" BOOLEAN NOT NULL DEFAULT true,
    "failed_verification_count" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(3),

    CONSTRAINT "two_factors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organizations" (
    "id" UUID NOT NULL,
    "type" "OrgType" NOT NULL DEFAULT 'CREATOR',
    "status" "OrgStatus" NOT NULL DEFAULT 'APPLIED',
    "slug" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "about" TEXT,
    "logo_asset_id" UUID,
    "banner_asset_id" UUID,
    "accent_color" TEXT,
    "gstin" TEXT,
    "support_email" TEXT,
    "commission_bps" INTEGER,
    "creator_plan" "CreatorPlan" NOT NULL DEFAULT 'STANDARD',
    "applied_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approved_by_id" UUID,
    "approved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "org_social_links" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "kind" "SocialLinkKind" NOT NULL,
    "url" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "org_social_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memberships" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "MemberRole" NOT NULL,
    "status" "MemberStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invitations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "kind" "InvitationKind" NOT NULL DEFAULT 'ORG_MEMBER',
    "email" TEXT NOT NULL,
    "role" "MemberRole" NOT NULL DEFAULT 'MEMBER',
    "token_hash" TEXT NOT NULL,
    "status" "InvitationStatus" NOT NULL DEFAULT 'PENDING',
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "inviter_id" UUID NOT NULL,
    "accepted_by_id" UUID,
    "responded_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "invitations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "categories" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "parent_id" UUID,
    "icon" TEXT,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "courses" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "created_by_id" UUID,
    "kind" "CourseKind" NOT NULL DEFAULT 'COURSE',
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "subtitle" TEXT,
    "description" TEXT,
    "outcomes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "prerequisites" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "language" TEXT NOT NULL DEFAULT 'en',
    "level" "CourseLevel" NOT NULL DEFAULT 'BEGINNER',
    "category_id" UUID,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "thumbnail_asset_id" UUID,
    "status" "PublishStatus" NOT NULL DEFAULT 'DRAFT',
    "visibility" "CatalogVisibility" NOT NULL DEFAULT 'MARKETPLACE',
    "self_paced_enabled" BOOLEAN NOT NULL DEFAULT true,
    "live_enabled" BOOLEAN NOT NULL DEFAULT false,
    "estimated_minutes" INTEGER,
    "certificate_enabled" BOOLEAN NOT NULL DEFAULT true,
    "certificate_template_id" UUID,
    "refund_window_days" INTEGER NOT NULL DEFAULT 14,
    "published_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "courses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "course_sections" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "course_sections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lessons" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "section_id" UUID NOT NULL,
    "type" "LessonType" NOT NULL,
    "title" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "is_free_preview" BOOLEAN NOT NULL DEFAULT false,
    "release_after_days" INTEGER,
    "release_at" TIMESTAMPTZ(3),
    "duration_sec" INTEGER,
    "body" TEXT,
    "video_asset_id" UUID,
    "lab_ref" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "lessons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lesson_resources" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "lesson_id" UUID NOT NULL,
    "media_asset_id" UUID NOT NULL,
    "title" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lesson_resources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cohorts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3),
    "enrollment_opens_at" TIMESTAMPTZ(3),
    "enrollment_closes_at" TIMESTAMPTZ(3),
    "capacity" INTEGER,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "status" "CohortStatus" NOT NULL DEFAULT 'DRAFT',
    "community_url" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cohorts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "enrollments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "cohort_id" UUID,
    "source" "EnrollmentSource" NOT NULL,
    "order_item_id" UUID,
    "subscription_id" UUID,
    "org_license_id" UUID,
    "program_enrollment_id" UUID,
    "status" "EnrollmentStatus" NOT NULL DEFAULT 'ACTIVE',
    "activated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "progress_bps" INTEGER NOT NULL DEFAULT 0,
    "last_activity_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lesson_progress" (
    "id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "lesson_id" UUID NOT NULL,
    "status" "ProgressStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "seconds_watched" INTEGER NOT NULL DEFAULT 0,
    "last_position_sec" INTEGER NOT NULL DEFAULT 0,
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "lesson_progress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "live_sessions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "purpose" "LiveSessionPurpose" NOT NULL,
    "course_id" UUID,
    "cohort_id" UUID,
    "project_instance_id" UUID,
    "program_cohort_id" UUID,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "scheduled_start_at" TIMESTAMPTZ(3) NOT NULL,
    "scheduled_end_at" TIMESTAMPTZ(3) NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "provider" "LiveProvider" NOT NULL DEFAULT 'EXTERNAL_LINK',
    "provider_session_ref" TEXT,
    "join_url" TEXT,
    "host_user_id" UUID NOT NULL,
    "status" "LiveSessionStatus" NOT NULL DEFAULT 'SCHEDULED',
    "started_at" TIMESTAMPTZ(3),
    "ended_at" TIMESTAMPTZ(3),
    "recording_video_asset_id" UUID,
    "recording_lesson_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "live_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quizzes" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "lesson_id" UUID,
    "title" TEXT NOT NULL,
    "instructions" TEXT,
    "time_limit_sec" INTEGER,
    "max_attempts" INTEGER,
    "pass_bps" INTEGER NOT NULL DEFAULT 6000,
    "draw_count" INTEGER,
    "shuffle_questions" BOOLEAN NOT NULL DEFAULT true,
    "shuffle_options" BOOLEAN NOT NULL DEFAULT true,
    "show_answers" "QuizShowAnswers" NOT NULL DEFAULT 'AFTER_ATTEMPT',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "quizzes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quiz_questions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "quiz_id" UUID NOT NULL,
    "type" "QuestionType" NOT NULL,
    "prompt" TEXT NOT NULL,
    "correct_text" TEXT,
    "points" INTEGER NOT NULL DEFAULT 1,
    "explanation" TEXT,
    "pool_tag" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "quiz_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quiz_options" (
    "id" UUID NOT NULL,
    "question_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "is_correct" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "quiz_options_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quiz_attempts" (
    "id" UUID NOT NULL,
    "quiz_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "enrollment_id" UUID,
    "attempt_no" INTEGER NOT NULL,
    "seed" INTEGER NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "due_at" TIMESTAMPTZ(3),
    "submitted_at" TIMESTAMPTZ(3),
    "score_points" INTEGER,
    "max_points" INTEGER NOT NULL,
    "passed" BOOLEAN,
    "graded_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "quiz_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quiz_answers" (
    "id" UUID NOT NULL,
    "attempt_id" UUID NOT NULL,
    "question_id" UUID NOT NULL,
    "text_answer" TEXT,
    "is_correct" BOOLEAN,
    "points_awarded" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quiz_answers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quiz_answer_selections" (
    "answer_id" UUID NOT NULL,
    "option_id" UUID NOT NULL,

    CONSTRAINT "quiz_answer_selections_pkey" PRIMARY KEY ("answer_id","option_id")
);

-- CreateTable
CREATE TABLE "assignments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "lesson_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "instructions" TEXT NOT NULL,
    "grading_type" "GradingType" NOT NULL DEFAULT 'MANUAL',
    "max_points" INTEGER NOT NULL DEFAULT 100,
    "rubric_id" UUID,
    "due_offset_days" INTEGER,
    "allow_late" BOOLEAN NOT NULL DEFAULT true,
    "allow_resubmission" BOOLEAN NOT NULL DEFAULT true,
    "submission_kinds" "SubmissionKind"[] DEFAULT ARRAY['TEXT']::"SubmissionKind"[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assignment_submissions" (
    "id" UUID NOT NULL,
    "assignment_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "attempt_no" INTEGER NOT NULL DEFAULT 1,
    "text" TEXT,
    "repo_url" TEXT,
    "url" TEXT,
    "status" "SubmissionStatus" NOT NULL DEFAULT 'DRAFT',
    "submitted_at" TIMESTAMPTZ(3),
    "late" BOOLEAN NOT NULL DEFAULT false,
    "score_points" INTEGER,
    "feedback" TEXT,
    "graded_by_id" UUID,
    "graded_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "assignment_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "submission_files" (
    "id" UUID NOT NULL,
    "assignment_submission_id" UUID,
    "milestone_submission_id" UUID,
    "media_asset_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "submission_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "projects" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "created_by_id" UUID,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "tier" "ProjectTier" NOT NULL,
    "summary" TEXT NOT NULL,
    "brief" TEXT NOT NULL,
    "tech_stack" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "category_id" UUID,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "thumbnail_asset_id" UUID,
    "duration_weeks_min" INTEGER NOT NULL,
    "duration_weeks_max" INTEGER NOT NULL,
    "mentor_minutes_budget" INTEGER NOT NULL,
    "status" "PublishStatus" NOT NULL DEFAULT 'DRAFT',
    "visibility" "CatalogVisibility" NOT NULL DEFAULT 'MARKETPLACE',
    "difficulty" "CourseLevel",
    "rubric_id" UUID NOT NULL,
    "defense_required" BOOLEAN NOT NULL DEFAULT false,
    "partner_company_name" TEXT,
    "prerequisites" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "outcomes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "certificate_enabled" BOOLEAN NOT NULL DEFAULT true,
    "certificate_template_id" UUID,
    "refundable_until_kickoff" BOOLEAN NOT NULL DEFAULT true,
    "published_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "milestones" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "expected_week" INTEGER,
    "is_review_checkpoint" BOOLEAN NOT NULL DEFAULT false,
    "weight_bps" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "milestones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "milestone_deliverables" (
    "id" UUID NOT NULL,
    "milestone_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "label" TEXT NOT NULL,

    CONSTRAINT "milestone_deliverables_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_instances" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "source" "ProjectInstanceSource" NOT NULL,
    "order_item_id" UUID,
    "subscription_credit_id" UUID,
    "program_enrollment_id" UUID,
    "status" "ProjectInstanceStatus" NOT NULL DEFAULT 'PENDING_KICKOFF',
    "requested_mentor_level" "MentorLevel",
    "mentor_kickoff_at" TIMESTAMPTZ(3),
    "started_at" TIMESTAMPTZ(3),
    "due_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "final_score_bps" INTEGER,
    "repo_url" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "project_instances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mentor_assignments" (
    "id" UUID NOT NULL,
    "project_instance_id" UUID NOT NULL,
    "mentor_profile_id" UUID NOT NULL,
    "role" "MentorAssignmentRole" NOT NULL DEFAULT 'PRIMARY',
    "assigned_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "assigned_by_id" UUID,
    "unassigned_at" TIMESTAMPTZ(3),
    "payout_bps_override" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "mentor_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "milestone_submissions" (
    "id" UUID NOT NULL,
    "project_instance_id" UUID NOT NULL,
    "milestone_id" UUID NOT NULL,
    "attempt_no" INTEGER NOT NULL DEFAULT 1,
    "notes" TEXT,
    "repo_url" TEXT,
    "artifact_url" TEXT,
    "status" "MilestoneSubmissionStatus" NOT NULL DEFAULT 'SUBMITTED',
    "submitted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "milestone_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rubrics" (
    "id" UUID NOT NULL,
    "organization_id" UUID,
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "description" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rubrics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rubric_criteria" (
    "id" UUID NOT NULL,
    "rubric_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "weight_bps" INTEGER NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rubric_criteria_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rubric_levels" (
    "id" UUID NOT NULL,
    "criterion_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "description" TEXT,
    "score_bps" INTEGER NOT NULL,

    CONSTRAINT "rubric_levels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_reviews" (
    "id" UUID NOT NULL,
    "project_instance_id" UUID NOT NULL,
    "milestone_submission_id" UUID,
    "kind" "ProjectReviewKind" NOT NULL,
    "reviewer_id" UUID,
    "status" "ProjectReviewStatus" NOT NULL DEFAULT 'PENDING',
    "decision" "ReviewDecision",
    "overall_score_bps" INTEGER,
    "summary" TEXT,
    "turnaround_target_at" TIMESTAMPTZ(3),
    "started_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "project_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rubric_scores" (
    "id" UUID NOT NULL,
    "project_review_id" UUID NOT NULL,
    "rubric_criterion_id" UUID NOT NULL,
    "score_bps" INTEGER NOT NULL,
    "comment" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rubric_scores_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mentor_profiles" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "headline" TEXT NOT NULL,
    "bio" TEXT,
    "expertise_tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "level" "MentorLevel" NOT NULL DEFAULT 'ASSOCIATE',
    "status" "MentorStatus" NOT NULL DEFAULT 'APPLIED',
    "applied_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "vetted_by_id" UUID,
    "vetted_at" TIMESTAMPTZ(3),
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "languages" TEXT[] DEFAULT ARRAY['en']::TEXT[],
    "max_active_instances" INTEGER NOT NULL DEFAULT 5,
    "payout_bps" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "mentor_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prices" (
    "id" UUID NOT NULL,
    "item_type" "CommerceItemType" NOT NULL,
    "course_id" UUID,
    "cohort_id" UUID,
    "project_id" UUID,
    "plan_id" UUID,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "region" TEXT,
    "interval" "BillingInterval",
    "mentor_level" "MentorLevel",
    "amount_minor" BIGINT NOT NULL,
    "compare_at_minor" BIGINT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "effective_from" TIMESTAMPTZ(3),
    "effective_to" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "prices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "carts" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "anonymous_id" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "status" "CartStatus" NOT NULL DEFAULT 'ACTIVE',
    "converted_order_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "carts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cart_items" (
    "id" UUID NOT NULL,
    "cart_id" UUID NOT NULL,
    "item_type" "CommerceItemType" NOT NULL,
    "course_id" UUID,
    "cohort_id" UUID,
    "project_id" UUID,
    "plan_id" UUID,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "mentor_level" "MentorLevel",
    "added_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cart_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coupons" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "organization_id" UUID,
    "name" TEXT NOT NULL,
    "campaign" TEXT,
    "discount_type" "DiscountType" NOT NULL,
    "percent_bps" INTEGER,
    "amount_minor" BIGINT,
    "currency" TEXT,
    "min_subtotal_minor" BIGINT,
    "starts_at" TIMESTAMPTZ(3),
    "ends_at" TIMESTAMPTZ(3),
    "max_redemptions" INTEGER,
    "max_per_user" INTEGER NOT NULL DEFAULT 1,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "coupons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coupon_scope_items" (
    "id" UUID NOT NULL,
    "coupon_id" UUID NOT NULL,
    "kind" "CouponScopeKind" NOT NULL,
    "item_type" "CommerceItemType",
    "course_id" UUID,
    "project_id" UUID,
    "plan_id" UUID,
    "organization_id" UUID,

    CONSTRAINT "coupon_scope_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coupon_redemptions" (
    "id" UUID NOT NULL,
    "coupon_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "discount_minor" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "coupon_redemptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders" (
    "id" UUID NOT NULL,
    "order_no" SERIAL NOT NULL,
    "user_id" UUID NOT NULL,
    "status" "OrderStatus" NOT NULL DEFAULT 'DRAFT',
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "subtotal_minor" BIGINT NOT NULL DEFAULT 0,
    "discount_minor" BIGINT NOT NULL DEFAULT 0,
    "tax_minor" BIGINT NOT NULL DEFAULT 0,
    "total_minor" BIGINT NOT NULL DEFAULT 0,
    "coupon_id" UUID,
    "billing_name" TEXT NOT NULL,
    "billing_email" TEXT NOT NULL,
    "billing_phone" TEXT,
    "billing_gstin" TEXT,
    "billing_address_line1" TEXT,
    "billing_address_line2" TEXT,
    "billing_city" TEXT,
    "billing_state_code" TEXT,
    "billing_postal_code" TEXT,
    "billing_country" TEXT NOT NULL DEFAULT 'IN',
    "place_of_supply_state_code" TEXT,
    "placed_at" TIMESTAMPTZ(3),
    "paid_at" TIMESTAMPTZ(3),
    "expires_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_items" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "item_type" "CommerceItemType" NOT NULL,
    "course_id" UUID,
    "cohort_id" UUID,
    "project_id" UUID,
    "plan_id" UUID,
    "seller_organization_id" UUID,
    "title_snapshot" TEXT NOT NULL,
    "price_id" UUID,
    "mentor_level" "MentorLevel",
    "unit_amount_minor" BIGINT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "discount_minor" BIGINT NOT NULL DEFAULT 0,
    "tax_minor" BIGINT NOT NULL DEFAULT 0,
    "tax_rate_bps" INTEGER NOT NULL DEFAULT 0,
    "total_minor" BIGINT NOT NULL,
    "commission_bps_snapshot" INTEGER,
    "platform_fee_minor" BIGINT,
    "seller_earnings_minor" BIGINT,
    "refund_window_days" INTEGER NOT NULL DEFAULT 14,
    "refundable_until" TIMESTAMPTZ(3),
    "fulfillment_status" "FulfillmentStatus" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "order_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "order_id" UUID,
    "subscription_id" UUID,
    "org_license_id" UUID,
    "provider" "PaymentProviderKind" NOT NULL,
    "provider_order_ref" TEXT,
    "provider_payment_ref" TEXT,
    "method" "PaymentMethod",
    "amount_minor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "status" "PaymentStatus" NOT NULL DEFAULT 'CREATED',
    "failure_code" TEXT,
    "failure_message" TEXT,
    "captured_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refunds" (
    "id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "order_item_id" UUID,
    "kind" "RefundKind" NOT NULL DEFAULT 'ITEM',
    "amount_minor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "reason" "RefundReason" NOT NULL,
    "note" TEXT,
    "status" "RefundStatus" NOT NULL DEFAULT 'REQUESTED',
    "requested_by_id" UUID,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "provider_refund_ref" TEXT,
    "processed_at" TIMESTAMPTZ(3),
    "failure_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "refunds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_plans" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "audience" "PlanAudience" NOT NULL DEFAULT 'LEARNER',
    "name" TEXT NOT NULL,
    "tagline" TEXT,
    "description" TEXT,
    "trial_days" INTEGER NOT NULL DEFAULT 0,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "library_access" BOOLEAN NOT NULL DEFAULT false,
    "cohort_access" "CohortAccessLevel" NOT NULL DEFAULT 'NONE',
    "capstone_discount_bps" INTEGER NOT NULL DEFAULT 0,
    "ala_carte_discount_bps" INTEGER NOT NULL DEFAULT 0,
    "sprint_credits_per_month" INTEGER NOT NULL DEFAULT 0,
    "flagship_credits_per_year" INTEGER NOT NULL DEFAULT 0,
    "priority_mentor_matching" BOOLEAN NOT NULL DEFAULT false,
    "hiring_visibility" BOOLEAN NOT NULL DEFAULT false,
    "placement_support" BOOLEAN NOT NULL DEFAULT false,
    "portfolio_tier" "PortfolioTier" NOT NULL DEFAULT 'BASIC',
    "creator_commission_bps" INTEGER,
    "creator_priority_support" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "subscription_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plan_provider_refs" (
    "id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "provider" "PaymentProviderKind" NOT NULL,
    "mode" "ProviderMode" NOT NULL,
    "interval" "BillingInterval" NOT NULL,
    "currency" TEXT NOT NULL,
    "provider_plan_ref" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "plan_provider_refs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscriptions" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "organization_id" UUID,
    "plan_id" UUID NOT NULL,
    "provider" "PaymentProviderKind" NOT NULL DEFAULT 'RAZORPAY',
    "provider_sub_ref" TEXT,
    "origin_order_item_id" UUID,
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'INCOMPLETE',
    "interval" "BillingInterval" NOT NULL DEFAULT 'MONTHLY',
    "current_period_start" TIMESTAMPTZ(3),
    "current_period_end" TIMESTAMPTZ(3),
    "cancel_at_period_end" BOOLEAN NOT NULL DEFAULT false,
    "cancelled_at" TIMESTAMPTZ(3),
    "pending_plan_id" UUID,
    "pending_interval" "BillingInterval",
    "paused_at" TIMESTAMPTZ(3),
    "resumes_at" TIMESTAMPTZ(3),
    "ended_at" TIMESTAMPTZ(3),
    "trial_ends_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_credits" (
    "id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "credit_type" "CreditType" NOT NULL,
    "period_start" TIMESTAMPTZ(3) NOT NULL,
    "granted_count" INTEGER NOT NULL DEFAULT 0,
    "used_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "subscription_credits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "kind" "InvoiceKind" NOT NULL DEFAULT 'TAX_INVOICE',
    "payment_id" UUID NOT NULL,
    "refund_id" UUID,
    "number" TEXT NOT NULL,
    "series" TEXT NOT NULL DEFAULT 'INV',
    "issued_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "seller_gstin" TEXT,
    "buyer_name" TEXT NOT NULL,
    "buyer_gstin" TEXT,
    "place_of_supply_state_code" TEXT,
    "sac_code" TEXT,
    "taxable_minor" BIGINT NOT NULL,
    "cgst_minor" BIGINT NOT NULL DEFAULT 0,
    "sgst_minor" BIGINT NOT NULL DEFAULT 0,
    "igst_minor" BIGINT NOT NULL DEFAULT 0,
    "total_minor" BIGINT NOT NULL,
    "pdf_asset_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_lines" (
    "id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "order_item_id" UUID,
    "description" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "taxable_minor" BIGINT NOT NULL,
    "tax_rate_bps" INTEGER NOT NULL,
    "tax_minor" BIGINT NOT NULL,
    "total_minor" BIGINT NOT NULL,

    CONSTRAINT "invoice_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_series" (
    "id" UUID NOT NULL,
    "series" TEXT NOT NULL,
    "next_number" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "invoice_series_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_accounts" (
    "id" UUID NOT NULL,
    "owner_kind" "LedgerOwnerKind" NOT NULL,
    "kind" "LedgerAccountKind" NOT NULL,
    "organization_id" UUID,
    "mentor_profile_id" UUID,
    "user_id" UUID,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_transactions" (
    "id" UUID NOT NULL,
    "kind" "LedgerTransactionKind" NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "memo" TEXT,
    "payment_id" UUID,
    "order_item_id" UUID,
    "refund_id" UUID,
    "payout_id" UUID,
    "project_instance_id" UUID,
    "subscription_id" UUID,
    "created_by_id" UUID,
    "posted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_entries" (
    "id" UUID NOT NULL,
    "transaction_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "direction" "LedgerDirection" NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payouts" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "status" "PayoutStatus" NOT NULL DEFAULT 'DRAFT',
    "method" "PayoutMethod" NOT NULL DEFAULT 'MANUAL',
    "provider_ref" TEXT,
    "period_start" TIMESTAMPTZ(3),
    "period_end" TIMESTAMPTZ(3),
    "statement_asset_id" UUID,
    "initiated_by_id" UUID,
    "approved_by_id" UUID,
    "processed_at" TIMESTAMPTZ(3),
    "failure_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "programs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "certificate_template_id" UUID,
    "status" "ProgramStatus" NOT NULL DEFAULT 'DRAFT',
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "programs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "program_items" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "program_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "item_type" "ProgramItemType" NOT NULL,
    "course_id" UUID,
    "project_id" UUID,
    "required" BOOLEAN NOT NULL DEFAULT true,
    "unlock_after_item_id" UUID,

    CONSTRAINT "program_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "program_cohorts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "program_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "starts_at" TIMESTAMPTZ(3),
    "ends_at" TIMESTAMPTZ(3),
    "capacity" INTEGER,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "status" "CohortStatus" NOT NULL DEFAULT 'DRAFT',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "program_cohorts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "org_licenses" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "kind" "LicenseKind" NOT NULL,
    "program_id" UUID,
    "seats" INTEGER NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "contract_ref" TEXT,
    "contract_value_minor" BIGINT,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "scope_all" BOOLEAN NOT NULL DEFAULT false,
    "status" "LicenseStatus" NOT NULL DEFAULT 'DRAFT',
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "org_licenses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "license_scope_items" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "license_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,

    CONSTRAINT "license_scope_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "license_consumptions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "license_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "item_type" "ProgramItemType" NOT NULL,
    "course_id" UUID,
    "project_id" UUID,
    "amount_minor" BIGINT NOT NULL,
    "enrollment_id" UUID,
    "project_instance_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "license_consumptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "license_seats" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "license_id" UUID NOT NULL,
    "user_id" UUID,
    "invite_email" TEXT,
    "status" "SeatStatus" NOT NULL DEFAULT 'INVITED',
    "assigned_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activated_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "license_seats_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "program_enrollments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "program_cohort_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "license_seat_id" UUID,
    "status" "ProgramEnrollmentStatus" NOT NULL DEFAULT 'ENROLLED',
    "enrolled_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(3),
    "final_grade" "ProgramGrade",
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "program_enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_exports" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "kind" "ReportKind" NOT NULL,
    "program_cohort_id" UUID,
    "status" "ReportStatus" NOT NULL DEFAULT 'QUEUED',
    "row_count" INTEGER,
    "inline_csv" TEXT,
    "error" TEXT,
    "file_asset_id" UUID,
    "requested_by_id" UUID,
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "report_exports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "certificate_templates" (
    "id" UUID NOT NULL,
    "organization_id" UUID,
    "name" TEXT NOT NULL,
    "kind" "CertificateTemplateKind" NOT NULL DEFAULT 'GENERIC',
    "layout" "CertificateLayout" NOT NULL DEFAULT 'LANDSCAPE_A4',
    "heading" TEXT,
    "co_brand_partner_name" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "certificate_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credentials" (
    "id" UUID NOT NULL,
    "verification_code" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" "CredentialKind" NOT NULL,
    "enrollment_id" UUID,
    "course_id" UUID,
    "project_instance_id" UUID,
    "program_enrollment_id" UUID,
    "template_id" UUID,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "grade" TEXT,
    "co_brand_partner_name" TEXT,
    "issued_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "revoke_reason" TEXT,
    "pdf_asset_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "credentials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "portfolio_profiles" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "headline" TEXT,
    "about" TEXT,
    "visibility" "PortfolioVisibility" NOT NULL DEFAULT 'PRIVATE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "portfolio_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "portfolio_links" (
    "id" UUID NOT NULL,
    "portfolio_profile_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "url" TEXT NOT NULL,

    CONSTRAINT "portfolio_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "portfolio_featured_items" (
    "id" UUID NOT NULL,
    "portfolio_profile_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "credential_id" UUID,
    "project_instance_id" UUID,

    CONSTRAINT "portfolio_featured_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "discussion_threads" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "scope_type" "ThreadScopeType" NOT NULL,
    "course_id" UUID,
    "cohort_id" UUID,
    "lesson_id" UUID,
    "project_id" UUID,
    "project_instance_id" UUID,
    "author_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "kind" "ThreadKind" NOT NULL DEFAULT 'QUESTION',
    "status" "ThreadStatus" NOT NULL DEFAULT 'OPEN',
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "accepted_post_id" UUID,
    "reply_count" INTEGER NOT NULL DEFAULT 0,
    "last_activity_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "discussion_threads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "discussion_posts" (
    "id" UUID NOT NULL,
    "thread_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "parent_post_id" UUID,
    "body" TEXT NOT NULL,
    "status" "PostStatus" NOT NULL DEFAULT 'VISIBLE',
    "edited_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "discussion_posts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_assets" (
    "id" UUID NOT NULL,
    "organization_id" UUID,
    "uploaded_by_id" UUID,
    "storage" "StorageProvider" NOT NULL DEFAULT 'SUPABASE',
    "bucket" TEXT,
    "path" TEXT,
    "url" TEXT,
    "filename" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size_bytes" BIGINT NOT NULL DEFAULT 0,
    "kind" "MediaKind" NOT NULL DEFAULT 'OTHER',
    "status" "MediaStatus" NOT NULL DEFAULT 'UPLOADING',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "media_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "video_assets" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "provider" "VideoProvider" NOT NULL DEFAULT 'EXTERNAL',
    "provider_video_ref" TEXT,
    "playback_url" TEXT,
    "title" TEXT,
    "duration_sec" INTEGER,
    "status" "VideoStatus" NOT NULL DEFAULT 'UPLOAD_PENDING',
    "drm_enabled" BOOLEAN NOT NULL DEFAULT false,
    "source_asset_id" UUID,
    "uploaded_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "video_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_events" (
    "id" UUID NOT NULL,
    "provider" "WebhookProvider" NOT NULL,
    "event_ref" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "signature_valid" BOOLEAN NOT NULL DEFAULT false,
    "raw_body" TEXT NOT NULL,
    "status" "WebhookStatus" NOT NULL DEFAULT 'RECEIVED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_attempted_at" TIMESTAMPTZ(3),
    "processed_at" TIMESTAMPTZ(3),

    CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "category" "NotificationCategory" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "action_url" TEXT,
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "actor_user_id" UUID,
    "actor_kind" "ActorKind" NOT NULL DEFAULT 'USER',
    "organization_id" UUID,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" UUID NOT NULL,
    "ip" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_log_changes" (
    "id" UUID NOT NULL,
    "audit_log_id" UUID NOT NULL,
    "field" TEXT NOT NULL,
    "before" TEXT,
    "after" TEXT,

    CONSTRAINT "audit_log_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feature_flags" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "description" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "feature_flags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "gst_rate_bps" INTEGER NOT NULL,
    "default_commission_bps" INTEGER NOT NULL,
    "pro_commission_bps" INTEGER NOT NULL,
    "default_mentor_payout_bps" INTEGER NOT NULL,
    "prices_include_tax" BOOLEAN NOT NULL DEFAULT true,
    "default_refund_window_days" INTEGER NOT NULL,
    "refund_consumption_cap_bps" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "platform_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_tier_settings" (
    "tier" "ProjectTier" NOT NULL,
    "mentor_attributable_bps" INTEGER NOT NULL,
    "review_sla_hours" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "project_tier_settings_pkey" PRIMARY KEY ("tier")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_pseudonymous_id_key" ON "users"("pseudonymous_id");

-- CreateIndex
CREATE INDEX "users_role_idx" ON "users"("role");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_key" ON "sessions"("token");

-- CreateIndex
CREATE INDEX "sessions_user_id_created_at_idx" ON "sessions"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "sessions_expires_at_idx" ON "sessions"("expires_at");

-- CreateIndex
CREATE INDEX "accounts_user_id_idx" ON "accounts"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_provider_id_account_id_key" ON "accounts"("provider_id", "account_id");

-- CreateIndex
CREATE INDEX "verifications_identifier_idx" ON "verifications"("identifier");

-- CreateIndex
CREATE INDEX "verifications_expires_at_idx" ON "verifications"("expires_at");

-- CreateIndex
CREATE INDEX "two_factors_user_id_idx" ON "two_factors"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "organizations_slug_key" ON "organizations"("slug");

-- CreateIndex
CREATE INDEX "organizations_type_status_idx" ON "organizations"("type", "status");

-- CreateIndex
CREATE INDEX "organizations_logo_asset_id_idx" ON "organizations"("logo_asset_id");

-- CreateIndex
CREATE INDEX "organizations_banner_asset_id_idx" ON "organizations"("banner_asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "org_social_links_organization_id_kind_key" ON "org_social_links"("organization_id", "kind");

-- CreateIndex
CREATE INDEX "memberships_user_id_status_idx" ON "memberships"("user_id", "status");

-- CreateIndex
CREATE INDEX "memberships_organization_id_role_status_idx" ON "memberships"("organization_id", "role", "status");

-- CreateIndex
CREATE UNIQUE INDEX "memberships_organization_id_user_id_key" ON "memberships"("organization_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "invitations_token_hash_key" ON "invitations"("token_hash");

-- CreateIndex
CREATE INDEX "invitations_organization_id_status_idx" ON "invitations"("organization_id", "status");

-- CreateIndex
CREATE INDEX "invitations_email_idx" ON "invitations"("email");

-- CreateIndex
CREATE UNIQUE INDEX "categories_slug_key" ON "categories"("slug");

-- CreateIndex
CREATE INDEX "courses_status_visibility_idx" ON "courses"("status", "visibility");

-- CreateIndex
CREATE INDEX "courses_category_id_idx" ON "courses"("category_id");

-- CreateIndex
CREATE INDEX "courses_thumbnail_asset_id_idx" ON "courses"("thumbnail_asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "courses_organization_id_slug_key" ON "courses"("organization_id", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "courses_organization_id_id_key" ON "courses"("organization_id", "id");

-- CreateIndex
CREATE INDEX "course_sections_course_id_position_idx" ON "course_sections"("course_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "course_sections_course_id_id_key" ON "course_sections"("course_id", "id");

-- CreateIndex
CREATE INDEX "lessons_course_id_position_idx" ON "lessons"("course_id", "position");

-- CreateIndex
CREATE INDEX "lessons_section_id_position_idx" ON "lessons"("section_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "lessons_organization_id_id_key" ON "lessons"("organization_id", "id");

-- CreateIndex
CREATE INDEX "lesson_resources_lesson_id_idx" ON "lesson_resources"("lesson_id");

-- CreateIndex
CREATE INDEX "lesson_resources_media_asset_id_idx" ON "lesson_resources"("media_asset_id");

-- CreateIndex
CREATE INDEX "cohorts_course_id_status_idx" ON "cohorts"("course_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "cohorts_course_id_slug_key" ON "cohorts"("course_id", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "cohorts_course_id_id_key" ON "cohorts"("course_id", "id");

-- CreateIndex
CREATE INDEX "enrollments_course_id_status_idx" ON "enrollments"("course_id", "status");

-- CreateIndex
CREATE INDEX "enrollments_user_id_status_idx" ON "enrollments"("user_id", "status");

-- CreateIndex
CREATE INDEX "enrollments_status_expires_at_idx" ON "enrollments"("status", "expires_at");

-- CreateIndex
CREATE INDEX "enrollments_order_item_id_idx" ON "enrollments"("order_item_id");

-- CreateIndex
CREATE INDEX "enrollments_subscription_id_idx" ON "enrollments"("subscription_id");

-- CreateIndex
CREATE INDEX "enrollments_org_license_id_idx" ON "enrollments"("org_license_id");

-- CreateIndex
CREATE INDEX "enrollments_program_enrollment_id_idx" ON "enrollments"("program_enrollment_id");

-- CreateIndex
CREATE INDEX "enrollments_organization_id_course_id_idx" ON "enrollments"("organization_id", "course_id");

-- CreateIndex
CREATE UNIQUE INDEX "enrollments_user_id_course_id_cohort_id_key" ON "enrollments"("user_id", "course_id", "cohort_id");

-- CreateIndex
CREATE INDEX "lesson_progress_lesson_id_idx" ON "lesson_progress"("lesson_id");

-- CreateIndex
CREATE UNIQUE INDEX "lesson_progress_enrollment_id_lesson_id_key" ON "lesson_progress"("enrollment_id", "lesson_id");

-- CreateIndex
CREATE INDEX "live_sessions_cohort_id_scheduled_start_at_idx" ON "live_sessions"("cohort_id", "scheduled_start_at");

-- CreateIndex
CREATE INDEX "live_sessions_organization_id_status_scheduled_start_at_idx" ON "live_sessions"("organization_id", "status", "scheduled_start_at");

-- CreateIndex
CREATE INDEX "live_sessions_project_instance_id_idx" ON "live_sessions"("project_instance_id");

-- CreateIndex
CREATE INDEX "live_sessions_course_id_idx" ON "live_sessions"("course_id");

-- CreateIndex
CREATE INDEX "live_sessions_host_user_id_idx" ON "live_sessions"("host_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "quizzes_lesson_id_key" ON "quizzes"("lesson_id");

-- CreateIndex
CREATE UNIQUE INDEX "quizzes_organization_id_id_key" ON "quizzes"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "quizzes_organization_id_lesson_id_key" ON "quizzes"("organization_id", "lesson_id");

-- CreateIndex
CREATE INDEX "quiz_questions_quiz_id_position_idx" ON "quiz_questions"("quiz_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "quiz_options_question_id_position_key" ON "quiz_options"("question_id", "position");

-- CreateIndex
CREATE INDEX "quiz_attempts_user_id_idx" ON "quiz_attempts"("user_id");

-- CreateIndex
CREATE INDEX "quiz_attempts_enrollment_id_idx" ON "quiz_attempts"("enrollment_id");

-- CreateIndex
CREATE UNIQUE INDEX "quiz_attempts_quiz_id_user_id_attempt_no_key" ON "quiz_attempts"("quiz_id", "user_id", "attempt_no");

-- CreateIndex
CREATE UNIQUE INDEX "quiz_answers_attempt_id_question_id_key" ON "quiz_answers"("attempt_id", "question_id");

-- CreateIndex
CREATE UNIQUE INDEX "assignments_lesson_id_key" ON "assignments"("lesson_id");

-- CreateIndex
CREATE UNIQUE INDEX "assignments_organization_id_lesson_id_key" ON "assignments"("organization_id", "lesson_id");

-- CreateIndex
CREATE INDEX "assignment_submissions_assignment_id_status_idx" ON "assignment_submissions"("assignment_id", "status");

-- CreateIndex
CREATE INDEX "assignment_submissions_user_id_idx" ON "assignment_submissions"("user_id");

-- CreateIndex
CREATE INDEX "assignment_submissions_enrollment_id_idx" ON "assignment_submissions"("enrollment_id");

-- CreateIndex
CREATE UNIQUE INDEX "assignment_submissions_assignment_id_user_id_attempt_no_key" ON "assignment_submissions"("assignment_id", "user_id", "attempt_no");

-- CreateIndex
CREATE INDEX "submission_files_assignment_submission_id_idx" ON "submission_files"("assignment_submission_id");

-- CreateIndex
CREATE INDEX "submission_files_milestone_submission_id_idx" ON "submission_files"("milestone_submission_id");

-- CreateIndex
CREATE INDEX "submission_files_media_asset_id_idx" ON "submission_files"("media_asset_id");

-- CreateIndex
CREATE INDEX "projects_status_visibility_tier_idx" ON "projects"("status", "visibility", "tier");

-- CreateIndex
CREATE INDEX "projects_category_id_idx" ON "projects"("category_id");

-- CreateIndex
CREATE INDEX "projects_thumbnail_asset_id_idx" ON "projects"("thumbnail_asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "projects_organization_id_slug_key" ON "projects"("organization_id", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "projects_organization_id_id_key" ON "projects"("organization_id", "id");

-- CreateIndex
CREATE INDEX "milestones_project_id_position_idx" ON "milestones"("project_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "milestone_deliverables_milestone_id_position_key" ON "milestone_deliverables"("milestone_id", "position");

-- CreateIndex
CREATE INDEX "project_instances_project_id_status_idx" ON "project_instances"("project_id", "status");

-- CreateIndex
CREATE INDEX "project_instances_user_id_status_idx" ON "project_instances"("user_id", "status");

-- CreateIndex
CREATE INDEX "project_instances_order_item_id_idx" ON "project_instances"("order_item_id");

-- CreateIndex
CREATE INDEX "project_instances_program_enrollment_id_idx" ON "project_instances"("program_enrollment_id");

-- CreateIndex
CREATE INDEX "mentor_assignments_project_instance_id_idx" ON "mentor_assignments"("project_instance_id");

-- CreateIndex
CREATE INDEX "mentor_assignments_mentor_profile_id_unassigned_at_idx" ON "mentor_assignments"("mentor_profile_id", "unassigned_at");

-- CreateIndex
CREATE UNIQUE INDEX "mentor_assignments_one_active_primary_key" ON "mentor_assignments"("project_instance_id") WHERE (role = 'PRIMARY' AND unassigned_at IS NULL);

-- CreateIndex
CREATE INDEX "milestone_submissions_status_idx" ON "milestone_submissions"("status");

-- CreateIndex
CREATE INDEX "milestone_submissions_milestone_id_idx" ON "milestone_submissions"("milestone_id");

-- CreateIndex
CREATE UNIQUE INDEX "milestone_submissions_project_instance_id_milestone_id_atte_key" ON "milestone_submissions"("project_instance_id", "milestone_id", "attempt_no");

-- CreateIndex
CREATE INDEX "rubric_criteria_rubric_id_position_idx" ON "rubric_criteria"("rubric_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "rubric_levels_criterion_id_position_key" ON "rubric_levels"("criterion_id", "position");

-- CreateIndex
CREATE INDEX "project_reviews_project_instance_id_kind_idx" ON "project_reviews"("project_instance_id", "kind");

-- CreateIndex
CREATE INDEX "project_reviews_status_turnaround_target_at_idx" ON "project_reviews"("status", "turnaround_target_at");

-- CreateIndex
CREATE INDEX "project_reviews_reviewer_id_idx" ON "project_reviews"("reviewer_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_reviews_one_terminal_verdict_key" ON "project_reviews"("project_instance_id", "kind") WHERE (kind = 'MENTOR_FINAL' OR kind = 'DEFENSE') AND (decision = 'PASS' OR decision = 'FAIL');

-- CreateIndex
CREATE UNIQUE INDEX "rubric_scores_project_review_id_rubric_criterion_id_key" ON "rubric_scores"("project_review_id", "rubric_criterion_id");

-- CreateIndex
CREATE UNIQUE INDEX "mentor_profiles_user_id_key" ON "mentor_profiles"("user_id");

-- CreateIndex
CREATE INDEX "mentor_profiles_status_level_idx" ON "mentor_profiles"("status", "level");

-- CreateIndex
CREATE INDEX "prices_item_type_currency_region_active_idx" ON "prices"("item_type", "currency", "region", "active");

-- CreateIndex
CREATE INDEX "prices_course_id_idx" ON "prices"("course_id");

-- CreateIndex
CREATE INDEX "prices_cohort_id_idx" ON "prices"("cohort_id");

-- CreateIndex
CREATE INDEX "prices_project_id_idx" ON "prices"("project_id");

-- CreateIndex
CREATE INDEX "prices_plan_id_idx" ON "prices"("plan_id");

-- CreateIndex
CREATE UNIQUE INDEX "prices_one_active_key" ON "prices"("course_id", "cohort_id", "project_id", "plan_id", "currency", "region", "interval", "mentor_level") WHERE (active);

-- CreateIndex
CREATE INDEX "carts_user_id_status_idx" ON "carts"("user_id", "status");

-- CreateIndex
CREATE INDEX "carts_anonymous_id_status_idx" ON "carts"("anonymous_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "carts_one_active_per_user_key" ON "carts"("user_id") WHERE (status = 'ACTIVE' AND user_id IS NOT NULL);

-- CreateIndex
CREATE INDEX "cart_items_cart_id_idx" ON "cart_items"("cart_id");

-- CreateIndex
CREATE INDEX "cart_items_course_id_idx" ON "cart_items"("course_id");

-- CreateIndex
CREATE INDEX "cart_items_cohort_id_idx" ON "cart_items"("cohort_id");

-- CreateIndex
CREATE INDEX "cart_items_project_id_idx" ON "cart_items"("project_id");

-- CreateIndex
CREATE INDEX "cart_items_plan_id_idx" ON "cart_items"("plan_id");

-- CreateIndex
CREATE INDEX "coupons_organization_id_active_idx" ON "coupons"("organization_id", "active");

-- CreateIndex
CREATE INDEX "coupons_campaign_idx" ON "coupons"("campaign");

-- CreateIndex
CREATE INDEX "coupon_scope_items_coupon_id_idx" ON "coupon_scope_items"("coupon_id");

-- CreateIndex
CREATE INDEX "coupon_scope_items_course_id_idx" ON "coupon_scope_items"("course_id");

-- CreateIndex
CREATE INDEX "coupon_scope_items_project_id_idx" ON "coupon_scope_items"("project_id");

-- CreateIndex
CREATE INDEX "coupon_scope_items_plan_id_idx" ON "coupon_scope_items"("plan_id");

-- CreateIndex
CREATE INDEX "coupon_scope_items_organization_id_idx" ON "coupon_scope_items"("organization_id");

-- CreateIndex
CREATE INDEX "coupon_redemptions_user_id_coupon_id_idx" ON "coupon_redemptions"("user_id", "coupon_id");

-- CreateIndex
CREATE INDEX "coupon_redemptions_order_id_idx" ON "coupon_redemptions"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "coupon_redemptions_coupon_id_order_id_key" ON "coupon_redemptions"("coupon_id", "order_id");

-- CreateIndex
CREATE UNIQUE INDEX "orders_order_no_key" ON "orders"("order_no");

-- CreateIndex
CREATE INDEX "orders_user_id_status_idx" ON "orders"("user_id", "status");

-- CreateIndex
CREATE INDEX "orders_status_created_at_idx" ON "orders"("status", "created_at");

-- CreateIndex
CREATE INDEX "orders_status_expires_at_idx" ON "orders"("status", "expires_at");

-- CreateIndex
CREATE INDEX "order_items_order_id_idx" ON "order_items"("order_id");

-- CreateIndex
CREATE INDEX "order_items_seller_organization_id_created_at_idx" ON "order_items"("seller_organization_id", "created_at");

-- CreateIndex
CREATE INDEX "order_items_fulfillment_status_idx" ON "order_items"("fulfillment_status");

-- CreateIndex
CREATE INDEX "payments_order_id_idx" ON "payments"("order_id");

-- CreateIndex
CREATE INDEX "payments_subscription_id_idx" ON "payments"("subscription_id");

-- CreateIndex
CREATE INDEX "payments_org_license_id_idx" ON "payments"("org_license_id");

-- CreateIndex
CREATE INDEX "payments_status_created_at_idx" ON "payments"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "payments_provider_provider_payment_ref_key" ON "payments"("provider", "provider_payment_ref");

-- CreateIndex
CREATE UNIQUE INDEX "payments_provider_provider_order_ref_key" ON "payments"("provider", "provider_order_ref");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_provider_refund_ref_key" ON "refunds"("provider_refund_ref");

-- CreateIndex
CREATE INDEX "refunds_payment_id_idx" ON "refunds"("payment_id");

-- CreateIndex
CREATE INDEX "refunds_status_created_at_idx" ON "refunds"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_open_per_order_item_key" ON "refunds"("order_item_id") WHERE (order_item_id IS NOT NULL AND (status = 'REQUESTED' OR status = 'APPROVED' OR status = 'PROCESSING' OR status = 'PROCESSED'));

-- CreateIndex
CREATE UNIQUE INDEX "subscription_plans_code_key" ON "subscription_plans"("code");

-- CreateIndex
CREATE UNIQUE INDEX "plan_provider_refs_plan_id_provider_mode_interval_currency_key" ON "plan_provider_refs"("plan_id", "provider", "mode", "interval", "currency");

-- CreateIndex
CREATE INDEX "subscriptions_user_id_status_idx" ON "subscriptions"("user_id", "status");

-- CreateIndex
CREATE INDEX "subscriptions_organization_id_status_idx" ON "subscriptions"("organization_id", "status");

-- CreateIndex
CREATE INDEX "subscriptions_status_current_period_end_idx" ON "subscriptions"("status", "current_period_end");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_provider_provider_sub_ref_key" ON "subscriptions"("provider", "provider_sub_ref");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_one_live_per_user_key" ON "subscriptions"("user_id") WHERE (user_id IS NOT NULL AND (status = 'TRIALING' OR status = 'ACTIVE' OR status = 'PAST_DUE' OR status = 'PAUSED'));

-- CreateIndex
CREATE UNIQUE INDEX "subscription_credits_subscription_id_credit_type_period_sta_key" ON "subscription_credits"("subscription_id", "credit_type", "period_start");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_number_key" ON "invoices"("number");

-- CreateIndex
CREATE INDEX "invoices_payment_id_idx" ON "invoices"("payment_id");

-- CreateIndex
CREATE INDEX "invoices_pdf_asset_id_idx" ON "invoices"("pdf_asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_tax_per_payment_key" ON "invoices"("payment_id") WHERE (kind = 'TAX_INVOICE');

-- CreateIndex
CREATE UNIQUE INDEX "invoices_credit_per_refund_key" ON "invoices"("refund_id") WHERE (kind = 'CREDIT_NOTE');

-- CreateIndex
CREATE UNIQUE INDEX "invoice_lines_invoice_id_position_key" ON "invoice_lines"("invoice_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_series_series_key" ON "invoice_series"("series");

-- CreateIndex
CREATE INDEX "ledger_accounts_owner_kind_kind_currency_idx" ON "ledger_accounts"("owner_kind", "kind", "currency");

-- CreateIndex
CREATE INDEX "ledger_accounts_organization_id_idx" ON "ledger_accounts"("organization_id");

-- CreateIndex
CREATE INDEX "ledger_accounts_mentor_profile_id_idx" ON "ledger_accounts"("mentor_profile_id");

-- CreateIndex
CREATE INDEX "ledger_accounts_user_id_idx" ON "ledger_accounts"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_accounts_platform_key" ON "ledger_accounts"("kind", "currency") WHERE (owner_kind = 'PLATFORM');

-- CreateIndex
CREATE UNIQUE INDEX "ledger_accounts_organization_key" ON "ledger_accounts"("organization_id", "kind", "currency") WHERE (owner_kind = 'ORGANIZATION');

-- CreateIndex
CREATE UNIQUE INDEX "ledger_accounts_mentor_key" ON "ledger_accounts"("mentor_profile_id", "kind", "currency") WHERE (owner_kind = 'MENTOR');

-- CreateIndex
CREATE UNIQUE INDEX "ledger_accounts_user_key" ON "ledger_accounts"("user_id", "kind", "currency") WHERE (owner_kind = 'USER');

-- CreateIndex
CREATE UNIQUE INDEX "ledger_transactions_idempotency_key_key" ON "ledger_transactions"("idempotency_key");

-- CreateIndex
CREATE INDEX "ledger_transactions_kind_posted_at_idx" ON "ledger_transactions"("kind", "posted_at");

-- CreateIndex
CREATE INDEX "ledger_transactions_order_item_id_idx" ON "ledger_transactions"("order_item_id");

-- CreateIndex
CREATE INDEX "ledger_transactions_refund_id_idx" ON "ledger_transactions"("refund_id");

-- CreateIndex
CREATE INDEX "ledger_transactions_payout_id_idx" ON "ledger_transactions"("payout_id");

-- CreateIndex
CREATE INDEX "ledger_transactions_payment_id_idx" ON "ledger_transactions"("payment_id");

-- CreateIndex
CREATE INDEX "ledger_transactions_subscription_id_idx" ON "ledger_transactions"("subscription_id");

-- CreateIndex
CREATE INDEX "ledger_transactions_project_instance_id_idx" ON "ledger_transactions"("project_instance_id");

-- CreateIndex
CREATE INDEX "ledger_entries_account_id_created_at_idx" ON "ledger_entries"("account_id", "created_at");

-- CreateIndex
CREATE INDEX "ledger_entries_transaction_id_idx" ON "ledger_entries"("transaction_id");

-- CreateIndex
CREATE INDEX "payouts_account_id_status_idx" ON "payouts"("account_id", "status");

-- CreateIndex
CREATE INDEX "payouts_status_created_at_idx" ON "payouts"("status", "created_at");

-- CreateIndex
CREATE INDEX "payouts_statement_asset_id_idx" ON "payouts"("statement_asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "programs_organization_id_slug_key" ON "programs"("organization_id", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "programs_organization_id_id_key" ON "programs"("organization_id", "id");

-- CreateIndex
CREATE INDEX "program_items_program_id_position_idx" ON "program_items"("program_id", "position");

-- CreateIndex
CREATE INDEX "program_cohorts_program_id_status_idx" ON "program_cohorts"("program_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "program_cohorts_organization_id_id_key" ON "program_cohorts"("organization_id", "id");

-- CreateIndex
CREATE INDEX "org_licenses_organization_id_status_idx" ON "org_licenses"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "org_licenses_organization_id_id_key" ON "org_licenses"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "license_scope_items_license_id_course_id_key" ON "license_scope_items"("license_id", "course_id");

-- CreateIndex
CREATE INDEX "license_consumptions_license_id_created_at_idx" ON "license_consumptions"("license_id", "created_at");

-- CreateIndex
CREATE INDEX "license_consumptions_user_id_idx" ON "license_consumptions"("user_id");

-- CreateIndex
CREATE INDEX "license_consumptions_enrollment_id_idx" ON "license_consumptions"("enrollment_id");

-- CreateIndex
CREATE UNIQUE INDEX "license_consumptions_license_id_user_id_course_id_key" ON "license_consumptions"("license_id", "user_id", "course_id");

-- CreateIndex
CREATE UNIQUE INDEX "license_consumptions_license_id_user_id_project_id_key" ON "license_consumptions"("license_id", "user_id", "project_id");

-- CreateIndex
CREATE INDEX "license_seats_license_id_status_idx" ON "license_seats"("license_id", "status");

-- CreateIndex
CREATE INDEX "license_seats_user_id_idx" ON "license_seats"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "license_seats_license_id_user_id_key" ON "license_seats"("license_id", "user_id");

-- CreateIndex
CREATE INDEX "program_enrollments_user_id_idx" ON "program_enrollments"("user_id");

-- CreateIndex
CREATE INDEX "program_enrollments_license_seat_id_idx" ON "program_enrollments"("license_seat_id");

-- CreateIndex
CREATE UNIQUE INDEX "program_enrollments_program_cohort_id_user_id_key" ON "program_enrollments"("program_cohort_id", "user_id");

-- CreateIndex
CREATE INDEX "report_exports_organization_id_status_idx" ON "report_exports"("organization_id", "status");

-- CreateIndex
CREATE INDEX "report_exports_file_asset_id_idx" ON "report_exports"("file_asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "credentials_verification_code_key" ON "credentials"("verification_code");

-- CreateIndex
CREATE INDEX "credentials_user_id_kind_idx" ON "credentials"("user_id", "kind");

-- CreateIndex
CREATE INDEX "credentials_enrollment_id_idx" ON "credentials"("enrollment_id");

-- CreateIndex
CREATE INDEX "credentials_course_id_idx" ON "credentials"("course_id");

-- CreateIndex
CREATE INDEX "credentials_program_enrollment_id_idx" ON "credentials"("program_enrollment_id");

-- CreateIndex
CREATE INDEX "credentials_pdf_asset_id_idx" ON "credentials"("pdf_asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "credentials_one_per_course_key" ON "credentials"("user_id", "course_id") WHERE (kind = 'COURSE');

-- CreateIndex
CREATE UNIQUE INDEX "credentials_one_per_project_instance_key" ON "credentials"("project_instance_id") WHERE (kind = 'PROJECT');

-- CreateIndex
CREATE UNIQUE INDEX "credentials_one_per_program_enrollment_key" ON "credentials"("program_enrollment_id") WHERE (kind = 'PROGRAM');

-- CreateIndex
CREATE UNIQUE INDEX "portfolio_profiles_user_id_key" ON "portfolio_profiles"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "portfolio_profiles_slug_key" ON "portfolio_profiles"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "portfolio_links_portfolio_profile_id_position_key" ON "portfolio_links"("portfolio_profile_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "portfolio_featured_items_portfolio_profile_id_position_key" ON "portfolio_featured_items"("portfolio_profile_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "discussion_threads_accepted_post_id_key" ON "discussion_threads"("accepted_post_id");

-- CreateIndex
CREATE INDEX "discussion_threads_course_id_last_activity_at_idx" ON "discussion_threads"("course_id", "last_activity_at");

-- CreateIndex
CREATE INDEX "discussion_threads_cohort_id_last_activity_at_idx" ON "discussion_threads"("cohort_id", "last_activity_at");

-- CreateIndex
CREATE INDEX "discussion_threads_lesson_id_idx" ON "discussion_threads"("lesson_id");

-- CreateIndex
CREATE INDEX "discussion_threads_project_id_idx" ON "discussion_threads"("project_id");

-- CreateIndex
CREATE INDEX "discussion_threads_organization_id_last_activity_at_idx" ON "discussion_threads"("organization_id", "last_activity_at");

-- CreateIndex
CREATE INDEX "discussion_threads_author_id_idx" ON "discussion_threads"("author_id");

-- CreateIndex
CREATE INDEX "discussion_posts_thread_id_created_at_idx" ON "discussion_posts"("thread_id", "created_at");

-- CreateIndex
CREATE INDEX "discussion_posts_author_id_idx" ON "discussion_posts"("author_id");

-- CreateIndex
CREATE INDEX "media_assets_organization_id_kind_idx" ON "media_assets"("organization_id", "kind");

-- CreateIndex
CREATE INDEX "media_assets_uploaded_by_id_idx" ON "media_assets"("uploaded_by_id");

-- CreateIndex
CREATE INDEX "video_assets_organization_id_status_idx" ON "video_assets"("organization_id", "status");

-- CreateIndex
CREATE INDEX "video_assets_source_asset_id_idx" ON "video_assets"("source_asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "video_assets_provider_provider_video_ref_key" ON "video_assets"("provider", "provider_video_ref");

-- CreateIndex
CREATE INDEX "webhook_events_provider_status_received_at_idx" ON "webhook_events"("provider", "status", "received_at");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_events_provider_event_ref_key" ON "webhook_events"("provider", "event_ref");

-- CreateIndex
CREATE INDEX "notifications_user_id_read_at_created_at_idx" ON "notifications"("user_id", "read_at", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_entity_type_entity_id_idx" ON "audit_logs"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "audit_logs_organization_id_created_at_idx" ON "audit_logs"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_actor_user_id_created_at_idx" ON "audit_logs"("actor_user_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_log_changes_audit_log_id_idx" ON "audit_log_changes"("audit_log_id");

-- CreateIndex
CREATE UNIQUE INDEX "feature_flags_key_key" ON "feature_flags"("key");

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "two_factors" ADD CONSTRAINT "two_factors_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_logo_asset_id_fkey" FOREIGN KEY ("logo_asset_id") REFERENCES "media_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_banner_asset_id_fkey" FOREIGN KEY ("banner_asset_id") REFERENCES "media_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "org_social_links" ADD CONSTRAINT "org_social_links_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_inviter_id_fkey" FOREIGN KEY ("inviter_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_accepted_by_id_fkey" FOREIGN KEY ("accepted_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "categories" ADD CONSTRAINT "categories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "courses" ADD CONSTRAINT "courses_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "courses" ADD CONSTRAINT "courses_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "courses" ADD CONSTRAINT "courses_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "courses" ADD CONSTRAINT "courses_thumbnail_asset_id_fkey" FOREIGN KEY ("thumbnail_asset_id") REFERENCES "media_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "courses" ADD CONSTRAINT "courses_certificate_template_id_fkey" FOREIGN KEY ("certificate_template_id") REFERENCES "certificate_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_sections" ADD CONSTRAINT "course_sections_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_sections" ADD CONSTRAINT "course_sections_organization_id_course_id_fkey" FOREIGN KEY ("organization_id", "course_id") REFERENCES "courses"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_organization_id_course_id_fkey" FOREIGN KEY ("organization_id", "course_id") REFERENCES "courses"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_course_id_section_id_fkey" FOREIGN KEY ("course_id", "section_id") REFERENCES "course_sections"("course_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_video_asset_id_fkey" FOREIGN KEY ("video_asset_id") REFERENCES "video_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lesson_resources" ADD CONSTRAINT "lesson_resources_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lesson_resources" ADD CONSTRAINT "lesson_resources_organization_id_lesson_id_fkey" FOREIGN KEY ("organization_id", "lesson_id") REFERENCES "lessons"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lesson_resources" ADD CONSTRAINT "lesson_resources_media_asset_id_fkey" FOREIGN KEY ("media_asset_id") REFERENCES "media_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cohorts" ADD CONSTRAINT "cohorts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cohorts" ADD CONSTRAINT "cohorts_organization_id_course_id_fkey" FOREIGN KEY ("organization_id", "course_id") REFERENCES "courses"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_organization_id_course_id_fkey" FOREIGN KEY ("organization_id", "course_id") REFERENCES "courses"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_course_id_cohort_id_fkey" FOREIGN KEY ("course_id", "cohort_id") REFERENCES "cohorts"("course_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_org_license_id_fkey" FOREIGN KEY ("org_license_id") REFERENCES "org_licenses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_program_enrollment_id_fkey" FOREIGN KEY ("program_enrollment_id") REFERENCES "program_enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_enrollment_id_fkey" FOREIGN KEY ("enrollment_id") REFERENCES "enrollments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_lesson_id_fkey" FOREIGN KEY ("lesson_id") REFERENCES "lessons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_cohort_id_fkey" FOREIGN KEY ("cohort_id") REFERENCES "cohorts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_project_instance_id_fkey" FOREIGN KEY ("project_instance_id") REFERENCES "project_instances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_program_cohort_id_fkey" FOREIGN KEY ("program_cohort_id") REFERENCES "program_cohorts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_host_user_id_fkey" FOREIGN KEY ("host_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_recording_video_asset_id_fkey" FOREIGN KEY ("recording_video_asset_id") REFERENCES "video_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_recording_lesson_id_fkey" FOREIGN KEY ("recording_lesson_id") REFERENCES "lessons"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quizzes" ADD CONSTRAINT "quizzes_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quizzes" ADD CONSTRAINT "quizzes_organization_id_lesson_id_fkey" FOREIGN KEY ("organization_id", "lesson_id") REFERENCES "lessons"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_questions" ADD CONSTRAINT "quiz_questions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_questions" ADD CONSTRAINT "quiz_questions_organization_id_quiz_id_fkey" FOREIGN KEY ("organization_id", "quiz_id") REFERENCES "quizzes"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_options" ADD CONSTRAINT "quiz_options_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "quiz_questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_attempts" ADD CONSTRAINT "quiz_attempts_quiz_id_fkey" FOREIGN KEY ("quiz_id") REFERENCES "quizzes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_attempts" ADD CONSTRAINT "quiz_attempts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_attempts" ADD CONSTRAINT "quiz_attempts_enrollment_id_fkey" FOREIGN KEY ("enrollment_id") REFERENCES "enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_answers" ADD CONSTRAINT "quiz_answers_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "quiz_attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_answers" ADD CONSTRAINT "quiz_answers_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "quiz_questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_answer_selections" ADD CONSTRAINT "quiz_answer_selections_answer_id_fkey" FOREIGN KEY ("answer_id") REFERENCES "quiz_answers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_answer_selections" ADD CONSTRAINT "quiz_answer_selections_option_id_fkey" FOREIGN KEY ("option_id") REFERENCES "quiz_options"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_organization_id_lesson_id_fkey" FOREIGN KEY ("organization_id", "lesson_id") REFERENCES "lessons"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_rubric_id_fkey" FOREIGN KEY ("rubric_id") REFERENCES "rubrics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assignment_submissions" ADD CONSTRAINT "assignment_submissions_assignment_id_fkey" FOREIGN KEY ("assignment_id") REFERENCES "assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assignment_submissions" ADD CONSTRAINT "assignment_submissions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assignment_submissions" ADD CONSTRAINT "assignment_submissions_enrollment_id_fkey" FOREIGN KEY ("enrollment_id") REFERENCES "enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assignment_submissions" ADD CONSTRAINT "assignment_submissions_graded_by_id_fkey" FOREIGN KEY ("graded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "submission_files" ADD CONSTRAINT "submission_files_assignment_submission_id_fkey" FOREIGN KEY ("assignment_submission_id") REFERENCES "assignment_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "submission_files" ADD CONSTRAINT "submission_files_milestone_submission_id_fkey" FOREIGN KEY ("milestone_submission_id") REFERENCES "milestone_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "submission_files" ADD CONSTRAINT "submission_files_media_asset_id_fkey" FOREIGN KEY ("media_asset_id") REFERENCES "media_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_thumbnail_asset_id_fkey" FOREIGN KEY ("thumbnail_asset_id") REFERENCES "media_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_rubric_id_fkey" FOREIGN KEY ("rubric_id") REFERENCES "rubrics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_certificate_template_id_fkey" FOREIGN KEY ("certificate_template_id") REFERENCES "certificate_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "milestones" ADD CONSTRAINT "milestones_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "milestones" ADD CONSTRAINT "milestones_organization_id_project_id_fkey" FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "milestone_deliverables" ADD CONSTRAINT "milestone_deliverables_milestone_id_fkey" FOREIGN KEY ("milestone_id") REFERENCES "milestones"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_instances" ADD CONSTRAINT "project_instances_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_instances" ADD CONSTRAINT "project_instances_organization_id_project_id_fkey" FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_instances" ADD CONSTRAINT "project_instances_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_instances" ADD CONSTRAINT "project_instances_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_instances" ADD CONSTRAINT "project_instances_subscription_credit_id_fkey" FOREIGN KEY ("subscription_credit_id") REFERENCES "subscription_credits"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_instances" ADD CONSTRAINT "project_instances_program_enrollment_id_fkey" FOREIGN KEY ("program_enrollment_id") REFERENCES "program_enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mentor_assignments" ADD CONSTRAINT "mentor_assignments_project_instance_id_fkey" FOREIGN KEY ("project_instance_id") REFERENCES "project_instances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mentor_assignments" ADD CONSTRAINT "mentor_assignments_mentor_profile_id_fkey" FOREIGN KEY ("mentor_profile_id") REFERENCES "mentor_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mentor_assignments" ADD CONSTRAINT "mentor_assignments_assigned_by_id_fkey" FOREIGN KEY ("assigned_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "milestone_submissions" ADD CONSTRAINT "milestone_submissions_project_instance_id_fkey" FOREIGN KEY ("project_instance_id") REFERENCES "project_instances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "milestone_submissions" ADD CONSTRAINT "milestone_submissions_milestone_id_fkey" FOREIGN KEY ("milestone_id") REFERENCES "milestones"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rubrics" ADD CONSTRAINT "rubrics_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rubric_criteria" ADD CONSTRAINT "rubric_criteria_rubric_id_fkey" FOREIGN KEY ("rubric_id") REFERENCES "rubrics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rubric_levels" ADD CONSTRAINT "rubric_levels_criterion_id_fkey" FOREIGN KEY ("criterion_id") REFERENCES "rubric_criteria"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_reviews" ADD CONSTRAINT "project_reviews_project_instance_id_fkey" FOREIGN KEY ("project_instance_id") REFERENCES "project_instances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_reviews" ADD CONSTRAINT "project_reviews_milestone_submission_id_fkey" FOREIGN KEY ("milestone_submission_id") REFERENCES "milestone_submissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_reviews" ADD CONSTRAINT "project_reviews_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rubric_scores" ADD CONSTRAINT "rubric_scores_project_review_id_fkey" FOREIGN KEY ("project_review_id") REFERENCES "project_reviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rubric_scores" ADD CONSTRAINT "rubric_scores_rubric_criterion_id_fkey" FOREIGN KEY ("rubric_criterion_id") REFERENCES "rubric_criteria"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mentor_profiles" ADD CONSTRAINT "mentor_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mentor_profiles" ADD CONSTRAINT "mentor_profiles_vetted_by_id_fkey" FOREIGN KEY ("vetted_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prices" ADD CONSTRAINT "prices_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prices" ADD CONSTRAINT "prices_cohort_id_fkey" FOREIGN KEY ("cohort_id") REFERENCES "cohorts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prices" ADD CONSTRAINT "prices_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prices" ADD CONSTRAINT "prices_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "subscription_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carts" ADD CONSTRAINT "carts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carts" ADD CONSTRAINT "carts_converted_order_id_fkey" FOREIGN KEY ("converted_order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_cart_id_fkey" FOREIGN KEY ("cart_id") REFERENCES "carts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_cohort_id_fkey" FOREIGN KEY ("cohort_id") REFERENCES "cohorts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "subscription_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_scope_items" ADD CONSTRAINT "coupon_scope_items_coupon_id_fkey" FOREIGN KEY ("coupon_id") REFERENCES "coupons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_scope_items" ADD CONSTRAINT "coupon_scope_items_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_scope_items" ADD CONSTRAINT "coupon_scope_items_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_scope_items" ADD CONSTRAINT "coupon_scope_items_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "subscription_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_scope_items" ADD CONSTRAINT "coupon_scope_items_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_redemptions" ADD CONSTRAINT "coupon_redemptions_coupon_id_fkey" FOREIGN KEY ("coupon_id") REFERENCES "coupons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_redemptions" ADD CONSTRAINT "coupon_redemptions_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_redemptions" ADD CONSTRAINT "coupon_redemptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_coupon_id_fkey" FOREIGN KEY ("coupon_id") REFERENCES "coupons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_cohort_id_fkey" FOREIGN KEY ("cohort_id") REFERENCES "cohorts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "subscription_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_seller_organization_id_fkey" FOREIGN KEY ("seller_organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_price_id_fkey" FOREIGN KEY ("price_id") REFERENCES "prices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_org_license_id_fkey" FOREIGN KEY ("org_license_id") REFERENCES "org_licenses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plan_provider_refs" ADD CONSTRAINT "plan_provider_refs_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "subscription_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "subscription_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_origin_order_item_id_fkey" FOREIGN KEY ("origin_order_item_id") REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_pending_plan_id_fkey" FOREIGN KEY ("pending_plan_id") REFERENCES "subscription_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_credits" ADD CONSTRAINT "subscription_credits_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_refund_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "refunds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_pdf_asset_id_fkey" FOREIGN KEY ("pdf_asset_id") REFERENCES "media_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_mentor_profile_id_fkey" FOREIGN KEY ("mentor_profile_id") REFERENCES "mentor_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_refund_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "refunds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_payout_id_fkey" FOREIGN KEY ("payout_id") REFERENCES "payouts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_project_instance_id_fkey" FOREIGN KEY ("project_instance_id") REFERENCES "project_instances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "ledger_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_statement_asset_id_fkey" FOREIGN KEY ("statement_asset_id") REFERENCES "media_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_initiated_by_id_fkey" FOREIGN KEY ("initiated_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "programs" ADD CONSTRAINT "programs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "programs" ADD CONSTRAINT "programs_certificate_template_id_fkey" FOREIGN KEY ("certificate_template_id") REFERENCES "certificate_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "programs" ADD CONSTRAINT "programs_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "program_items" ADD CONSTRAINT "program_items_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "program_items" ADD CONSTRAINT "program_items_organization_id_program_id_fkey" FOREIGN KEY ("organization_id", "program_id") REFERENCES "programs"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "program_items" ADD CONSTRAINT "program_items_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "program_items" ADD CONSTRAINT "program_items_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "program_items" ADD CONSTRAINT "program_items_unlock_after_item_id_fkey" FOREIGN KEY ("unlock_after_item_id") REFERENCES "program_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "program_cohorts" ADD CONSTRAINT "program_cohorts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "program_cohorts" ADD CONSTRAINT "program_cohorts_organization_id_program_id_fkey" FOREIGN KEY ("organization_id", "program_id") REFERENCES "programs"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "org_licenses" ADD CONSTRAINT "org_licenses_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "org_licenses" ADD CONSTRAINT "org_licenses_program_id_fkey" FOREIGN KEY ("program_id") REFERENCES "programs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "license_scope_items" ADD CONSTRAINT "license_scope_items_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "license_scope_items" ADD CONSTRAINT "license_scope_items_organization_id_license_id_fkey" FOREIGN KEY ("organization_id", "license_id") REFERENCES "org_licenses"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "license_scope_items" ADD CONSTRAINT "license_scope_items_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "license_consumptions" ADD CONSTRAINT "license_consumptions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "license_consumptions" ADD CONSTRAINT "license_consumptions_organization_id_license_id_fkey" FOREIGN KEY ("organization_id", "license_id") REFERENCES "org_licenses"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "license_consumptions" ADD CONSTRAINT "license_consumptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "license_consumptions" ADD CONSTRAINT "license_consumptions_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "license_consumptions" ADD CONSTRAINT "license_consumptions_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "license_consumptions" ADD CONSTRAINT "license_consumptions_enrollment_id_fkey" FOREIGN KEY ("enrollment_id") REFERENCES "enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "license_consumptions" ADD CONSTRAINT "license_consumptions_project_instance_id_fkey" FOREIGN KEY ("project_instance_id") REFERENCES "project_instances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "license_seats" ADD CONSTRAINT "license_seats_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "license_seats" ADD CONSTRAINT "license_seats_organization_id_license_id_fkey" FOREIGN KEY ("organization_id", "license_id") REFERENCES "org_licenses"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "license_seats" ADD CONSTRAINT "license_seats_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "program_enrollments" ADD CONSTRAINT "program_enrollments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "program_enrollments" ADD CONSTRAINT "program_enrollments_organization_id_program_cohort_id_fkey" FOREIGN KEY ("organization_id", "program_cohort_id") REFERENCES "program_cohorts"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "program_enrollments" ADD CONSTRAINT "program_enrollments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "program_enrollments" ADD CONSTRAINT "program_enrollments_license_seat_id_fkey" FOREIGN KEY ("license_seat_id") REFERENCES "license_seats"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_exports" ADD CONSTRAINT "report_exports_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_exports" ADD CONSTRAINT "report_exports_program_cohort_id_fkey" FOREIGN KEY ("program_cohort_id") REFERENCES "program_cohorts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_exports" ADD CONSTRAINT "report_exports_file_asset_id_fkey" FOREIGN KEY ("file_asset_id") REFERENCES "media_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_exports" ADD CONSTRAINT "report_exports_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate_templates" ADD CONSTRAINT "certificate_templates_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credentials" ADD CONSTRAINT "credentials_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credentials" ADD CONSTRAINT "credentials_enrollment_id_fkey" FOREIGN KEY ("enrollment_id") REFERENCES "enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credentials" ADD CONSTRAINT "credentials_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credentials" ADD CONSTRAINT "credentials_project_instance_id_fkey" FOREIGN KEY ("project_instance_id") REFERENCES "project_instances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credentials" ADD CONSTRAINT "credentials_program_enrollment_id_fkey" FOREIGN KEY ("program_enrollment_id") REFERENCES "program_enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credentials" ADD CONSTRAINT "credentials_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "certificate_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credentials" ADD CONSTRAINT "credentials_pdf_asset_id_fkey" FOREIGN KEY ("pdf_asset_id") REFERENCES "media_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portfolio_profiles" ADD CONSTRAINT "portfolio_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portfolio_links" ADD CONSTRAINT "portfolio_links_portfolio_profile_id_fkey" FOREIGN KEY ("portfolio_profile_id") REFERENCES "portfolio_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portfolio_featured_items" ADD CONSTRAINT "portfolio_featured_items_portfolio_profile_id_fkey" FOREIGN KEY ("portfolio_profile_id") REFERENCES "portfolio_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portfolio_featured_items" ADD CONSTRAINT "portfolio_featured_items_credential_id_fkey" FOREIGN KEY ("credential_id") REFERENCES "credentials"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portfolio_featured_items" ADD CONSTRAINT "portfolio_featured_items_project_instance_id_fkey" FOREIGN KEY ("project_instance_id") REFERENCES "project_instances"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discussion_threads" ADD CONSTRAINT "discussion_threads_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discussion_threads" ADD CONSTRAINT "discussion_threads_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discussion_threads" ADD CONSTRAINT "discussion_threads_cohort_id_fkey" FOREIGN KEY ("cohort_id") REFERENCES "cohorts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discussion_threads" ADD CONSTRAINT "discussion_threads_lesson_id_fkey" FOREIGN KEY ("lesson_id") REFERENCES "lessons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discussion_threads" ADD CONSTRAINT "discussion_threads_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discussion_threads" ADD CONSTRAINT "discussion_threads_project_instance_id_fkey" FOREIGN KEY ("project_instance_id") REFERENCES "project_instances"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discussion_threads" ADD CONSTRAINT "discussion_threads_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discussion_threads" ADD CONSTRAINT "discussion_threads_accepted_post_id_fkey" FOREIGN KEY ("accepted_post_id") REFERENCES "discussion_posts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discussion_posts" ADD CONSTRAINT "discussion_posts_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "discussion_threads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discussion_posts" ADD CONSTRAINT "discussion_posts_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discussion_posts" ADD CONSTRAINT "discussion_posts_parent_post_id_fkey" FOREIGN KEY ("parent_post_id") REFERENCES "discussion_posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "video_assets" ADD CONSTRAINT "video_assets_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "video_assets" ADD CONSTRAINT "video_assets_source_asset_id_fkey" FOREIGN KEY ("source_asset_id") REFERENCES "media_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "video_assets" ADD CONSTRAINT "video_assets_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_log_changes" ADD CONSTRAINT "audit_log_changes_audit_log_id_fkey" FOREIGN KEY ("audit_log_id") REFERENCES "audit_logs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "feature_flags" ADD CONSTRAINT "feature_flags_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ═══════════════════════════════════════════════════════════════════════════════════════════════
-- Hand-written invariants
--
-- Everything below is part of the schema contract but cannot be expressed in prisma/schema.prisma:
-- CHECK constraints, expression and NULLS NOT DISTINCT uniques, full-text indexes, ledger and audit
-- triggers, reference rows, row-level security and privileges. tests/integration/schema.test.ts and
-- tests/integration/ledger-immutability.test.ts assert them.
-- Requires PostgreSQL 15 or later (NULLS NOT DISTINCT).
-- ═══════════════════════════════════════════════════════════════════════════════════════════════

-- ─── 1. Uniqueness Prisma cannot express ─────────────────────────────────────────────────────────

-- One enrollment per (user, course, cohort), with a NULL cohort (self-paced) counted as a value.
DROP INDEX "enrollments_user_id_course_id_cohort_id_key";
CREATE UNIQUE INDEX "enrollments_user_id_course_id_cohort_id_key"
  ON "enrollments" ("user_id", "course_id", "cohort_id") NULLS NOT DISTINCT;

-- At most one active price per target, currency, region, interval and mentor level, with NULLs counted as
-- values. Checkout reads the active price with findFirst, so two would make the charged amount arbitrary.
DROP INDEX "prices_one_active_key";
CREATE UNIQUE INDEX "prices_one_active_key"
  ON "prices" ("course_id", "cohort_id", "project_id", "plan_id", "currency", "region", "interval", "mentor_level")
  NULLS NOT DISTINCT WHERE "active";

-- Case-insensitive identity and codes.
CREATE UNIQUE INDEX "users_email_ci_key" ON "users" (lower("email"));
CREATE UNIQUE INDEX "coupons_code_ci_key" ON "coupons" (lower("code"));

-- One PENDING invitation per organization and email.
CREATE UNIQUE INDEX "invitations_pending_per_org_email_key"
  ON "invitations" ("organization_id", lower("email"))
  WHERE "status" = 'PENDING';

-- The same email cannot hold two unclaimed seats on one licence.
CREATE UNIQUE INDEX "license_seats_invited_email_key"
  ON "license_seats" ("license_id", lower("invite_email"))
  WHERE "user_id" IS NULL AND "invite_email" IS NOT NULL;

-- ─── 2. Polymorphic targets: the FK that is set matches the discriminator ───────────────────────

ALTER TABLE "prices" ADD CONSTRAINT "prices_target_matches_item_type" CHECK (
  ("item_type" = 'COURSE'      AND "course_id"  IS NOT NULL AND num_nonnulls("cohort_id", "project_id", "plan_id") = 0) OR
  ("item_type" = 'COHORT_SEAT' AND "cohort_id"  IS NOT NULL AND num_nonnulls("course_id", "project_id", "plan_id") = 0) OR
  ("item_type" = 'PROJECT'     AND "project_id" IS NOT NULL AND num_nonnulls("course_id", "cohort_id", "plan_id") = 0) OR
  ("item_type" = 'PLAN'        AND "plan_id"    IS NOT NULL AND num_nonnulls("course_id", "cohort_id", "project_id") = 0)
);
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_target_matches_item_type" CHECK (
  ("item_type" = 'COURSE'      AND "course_id"  IS NOT NULL AND num_nonnulls("cohort_id", "project_id", "plan_id") = 0) OR
  ("item_type" = 'COHORT_SEAT' AND "cohort_id"  IS NOT NULL AND num_nonnulls("course_id", "project_id", "plan_id") = 0) OR
  ("item_type" = 'PROJECT'     AND "project_id" IS NOT NULL AND num_nonnulls("course_id", "cohort_id", "plan_id") = 0) OR
  ("item_type" = 'PLAN'        AND "plan_id"    IS NOT NULL AND num_nonnulls("course_id", "cohort_id", "project_id") = 0)
);
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_target_matches_item_type" CHECK (
  ("item_type" = 'COURSE'      AND "course_id"  IS NOT NULL AND num_nonnulls("cohort_id", "project_id", "plan_id") = 0) OR
  ("item_type" = 'COHORT_SEAT' AND "cohort_id"  IS NOT NULL AND num_nonnulls("course_id", "project_id", "plan_id") = 0) OR
  ("item_type" = 'PROJECT'     AND "project_id" IS NOT NULL AND num_nonnulls("course_id", "cohort_id", "plan_id") = 0) OR
  ("item_type" = 'PLAN'        AND "plan_id"    IS NOT NULL AND num_nonnulls("course_id", "cohort_id", "project_id") = 0)
);
ALTER TABLE "program_items" ADD CONSTRAINT "program_items_target_matches_item_type" CHECK (
  ("item_type" = 'COURSE'  AND "course_id"  IS NOT NULL AND "project_id" IS NULL) OR
  ("item_type" = 'PROJECT' AND "project_id" IS NOT NULL AND "course_id"  IS NULL)
);
ALTER TABLE "license_consumptions" ADD CONSTRAINT "license_consumptions_target_matches_item_type" CHECK (
  ("item_type" = 'COURSE'  AND "course_id"  IS NOT NULL AND "project_id" IS NULL) OR
  ("item_type" = 'PROJECT' AND "project_id" IS NOT NULL AND "course_id"  IS NULL)
);
ALTER TABLE "coupon_scope_items" ADD CONSTRAINT "coupon_scope_items_target_matches_kind" CHECK (
  ("kind" = 'ITEM_TYPE'    AND "item_type"       IS NOT NULL AND num_nonnulls("course_id", "project_id", "plan_id", "organization_id") = 0) OR
  ("kind" = 'COURSE'       AND "course_id"       IS NOT NULL AND num_nonnulls("project_id", "plan_id", "organization_id") = 0 AND "item_type" IS NULL) OR
  ("kind" = 'PROJECT'      AND "project_id"      IS NOT NULL AND num_nonnulls("course_id", "plan_id", "organization_id") = 0 AND "item_type" IS NULL) OR
  ("kind" = 'PLAN'         AND "plan_id"         IS NOT NULL AND num_nonnulls("course_id", "project_id", "organization_id") = 0 AND "item_type" IS NULL) OR
  ("kind" = 'ORGANIZATION' AND "organization_id" IS NOT NULL AND num_nonnulls("course_id", "project_id", "plan_id") = 0 AND "item_type" IS NULL)
);
ALTER TABLE "credentials" ADD CONSTRAINT "credentials_source_matches_kind" CHECK (
  ("kind" = 'COURSE'  AND "course_id"             IS NOT NULL AND num_nonnulls("project_instance_id", "program_enrollment_id") = 0) OR
  ("kind" = 'PROJECT' AND "project_instance_id"   IS NOT NULL AND num_nonnulls("course_id", "enrollment_id", "program_enrollment_id") = 0) OR
  ("kind" = 'PROGRAM' AND "program_enrollment_id" IS NOT NULL AND num_nonnulls("course_id", "enrollment_id", "project_instance_id") = 0)
);
ALTER TABLE "submission_files" ADD CONSTRAINT "submission_files_exactly_one_parent"
  CHECK (num_nonnulls("assignment_submission_id", "milestone_submission_id") = 1);
ALTER TABLE "payments" ADD CONSTRAINT "payments_exactly_one_target"
  CHECK (num_nonnulls("order_id", "subscription_id", "org_license_id") = 1);
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_exactly_one_owner"
  CHECK (num_nonnulls("user_id", "organization_id") = 1);
ALTER TABLE "portfolio_featured_items" ADD CONSTRAINT "portfolio_featured_items_exactly_one_target"
  CHECK (num_nonnulls("credential_id", "project_instance_id") = 1);
ALTER TABLE "carts" ADD CONSTRAINT "carts_has_owner"
  CHECK (num_nonnulls("user_id", "anonymous_id") >= 1);
ALTER TABLE "license_seats" ADD CONSTRAINT "license_seats_has_holder"
  CHECK (num_nonnulls("user_id", "invite_email") >= 1);
ALTER TABLE "discussion_threads" ADD CONSTRAINT "discussion_threads_scope_matches_type" CHECK (
  ("scope_type" = 'COURSE'           AND "course_id"           IS NOT NULL) OR
  ("scope_type" = 'COHORT'           AND "cohort_id"           IS NOT NULL) OR
  ("scope_type" = 'LESSON'           AND "lesson_id"           IS NOT NULL) OR
  ("scope_type" = 'PROJECT'          AND "project_id"          IS NOT NULL) OR
  ("scope_type" = 'PROJECT_INSTANCE' AND "project_instance_id" IS NOT NULL)
);
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_storage_location" CHECK (
  ("storage" = 'SUPABASE'     AND "bucket" IS NOT NULL AND "path" IS NOT NULL) OR
  ("storage" = 'EXTERNAL_URL' AND "url"    IS NOT NULL)
);
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_owner_matches_kind" CHECK (
  ("owner_kind" = 'PLATFORM'     AND num_nonnulls("organization_id", "mentor_profile_id", "user_id") = 0
                                 AND "kind" IN ('GATEWAY_CLEARING', 'PLATFORM_REVENUE', 'TAX_PAYABLE', 'REFUNDS_PAYABLE')) OR
  ("owner_kind" = 'ORGANIZATION' AND "organization_id" IS NOT NULL AND num_nonnulls("mentor_profile_id", "user_id") = 0
                                 AND "kind" = 'EARNINGS_PAYABLE') OR
  ("owner_kind" = 'MENTOR'       AND "mentor_profile_id" IS NOT NULL AND num_nonnulls("organization_id", "user_id") = 0
                                 AND "kind" = 'EARNINGS_PAYABLE') OR
  ("owner_kind" = 'USER'         AND "user_id" IS NOT NULL AND num_nonnulls("organization_id", "mentor_profile_id") = 0
                                 AND "kind" = 'CREDIT')
);

-- A grant source implies its foreign key (the reverse is not required: a program enrollment may also
-- carry the licence it draws on).
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_source_has_reference" CHECK (
  ("source" <> 'PURCHASE'     OR "order_item_id"         IS NOT NULL) AND
  ("source" <> 'SUBSCRIPTION' OR "subscription_id"       IS NOT NULL) AND
  ("source" <> 'ORG_LICENSE'  OR "org_license_id"        IS NOT NULL) AND
  ("source" <> 'PROGRAM'      OR "program_enrollment_id" IS NOT NULL)
);
ALTER TABLE "project_instances" ADD CONSTRAINT "project_instances_source_has_reference" CHECK (
  ("source" <> 'PURCHASE'            OR "order_item_id"          IS NOT NULL) AND
  ("source" <> 'SUBSCRIPTION_CREDIT' OR "subscription_credit_id" IS NOT NULL) AND
  ("source" <> 'PROGRAM'             OR "program_enrollment_id"  IS NOT NULL)
);

-- Coupons: percent coupons carry a rate, fixed coupons an amount and currency.
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_discount_matches_type" CHECK (
  ("discount_type" = 'PERCENT'      AND "percent_bps" BETWEEN 1 AND 10000 AND "amount_minor" IS NULL) OR
  ("discount_type" = 'FIXED_AMOUNT' AND "amount_minor" > 0 AND "currency" IS NOT NULL AND "percent_bps" IS NULL)
);

-- ─── 3. Money and range sanity ───────────────────────────────────────────────────────────────────

ALTER TABLE "prices" ADD CONSTRAINT "prices_amounts_nonnegative"
  CHECK ("amount_minor" >= 0 AND ("compare_at_minor" IS NULL OR "compare_at_minor" >= 0));
ALTER TABLE "orders" ADD CONSTRAINT "orders_amounts_nonnegative"
  CHECK ("subtotal_minor" >= 0 AND "discount_minor" >= 0 AND "tax_minor" >= 0 AND "total_minor" >= 0);
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_amounts_nonnegative"
  CHECK ("unit_amount_minor" >= 0 AND "discount_minor" >= 0 AND "tax_minor" >= 0 AND "total_minor" >= 0
         AND "quantity" > 0
         AND ("platform_fee_minor" IS NULL OR "platform_fee_minor" >= 0)
         AND ("seller_earnings_minor" IS NULL OR "seller_earnings_minor" >= 0));
ALTER TABLE "payments" ADD CONSTRAINT "payments_amount_nonnegative" CHECK ("amount_minor" >= 0);
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_amount_positive" CHECK ("amount_minor" > 0);
ALTER TABLE "coupon_redemptions" ADD CONSTRAINT "coupon_redemptions_discount_nonnegative" CHECK ("discount_minor" >= 0);
ALTER TABLE "license_consumptions" ADD CONSTRAINT "license_consumptions_amount_positive" CHECK ("amount_minor" > 0);
ALTER TABLE "org_licenses" ADD CONSTRAINT "org_licenses_values_valid"
  CHECK ("seats" >= 0 AND ("contract_value_minor" IS NULL OR "contract_value_minor" >= 0) AND "ends_at" > "starts_at");
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_amount_positive" CHECK ("amount_minor" > 0);
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_amount_positive" CHECK ("amount_minor" > 0);
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_amounts_nonnegative"
  CHECK ("taxable_minor" >= 0 AND "cgst_minor" >= 0 AND "sgst_minor" >= 0 AND "igst_minor" >= 0 AND "total_minor" >= 0);
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_amounts_nonnegative"
  CHECK ("taxable_minor" >= 0 AND "tax_minor" >= 0 AND "total_minor" >= 0 AND "quantity" > 0);
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_quantity_positive" CHECK ("quantity" > 0);

-- Currency codes are upper-case ISO 4217, so 'inr' cannot open a second set of ledger accounts.
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "prices" ADD CONSTRAINT "prices_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "orders" ADD CONSTRAINT "orders_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "payments" ADD CONSTRAINT "payments_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');

-- Basis points are 0..10000.
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_commission_bps_range"
  CHECK ("commission_bps" IS NULL OR "commission_bps" BETWEEN 0 AND 10000);
ALTER TABLE "mentor_profiles" ADD CONSTRAINT "mentor_profiles_payout_bps_range"
  CHECK ("payout_bps" IS NULL OR "payout_bps" BETWEEN 0 AND 10000);
ALTER TABLE "mentor_assignments" ADD CONSTRAINT "mentor_assignments_payout_bps_range"
  CHECK ("payout_bps_override" IS NULL OR "payout_bps_override" BETWEEN 0 AND 10000);
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_bps_range"
  CHECK ("tax_rate_bps" BETWEEN 0 AND 10000
         AND ("commission_bps_snapshot" IS NULL OR "commission_bps_snapshot" BETWEEN 0 AND 10000));
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_progress_bps_range" CHECK ("progress_bps" BETWEEN 0 AND 10000);
ALTER TABLE "quizzes" ADD CONSTRAINT "quizzes_pass_bps_range" CHECK ("pass_bps" BETWEEN 0 AND 10000);
ALTER TABLE "rubric_criteria" ADD CONSTRAINT "rubric_criteria_weight_bps_range" CHECK ("weight_bps" BETWEEN 0 AND 10000);
ALTER TABLE "rubric_levels" ADD CONSTRAINT "rubric_levels_score_bps_range" CHECK ("score_bps" BETWEEN 0 AND 10000);
ALTER TABLE "rubric_scores" ADD CONSTRAINT "rubric_scores_score_bps_range" CHECK ("score_bps" BETWEEN 0 AND 10000);
ALTER TABLE "project_reviews" ADD CONSTRAINT "project_reviews_score_bps_range"
  CHECK ("overall_score_bps" IS NULL OR "overall_score_bps" BETWEEN 0 AND 10000);
ALTER TABLE "project_instances" ADD CONSTRAINT "project_instances_score_bps_range"
  CHECK ("final_score_bps" IS NULL OR "final_score_bps" BETWEEN 0 AND 10000);
ALTER TABLE "milestones" ADD CONSTRAINT "milestones_weight_bps_range"
  CHECK ("weight_bps" IS NULL OR "weight_bps" BETWEEN 0 AND 10000);
ALTER TABLE "platform_settings" ADD CONSTRAINT "platform_settings_bps_range"
  CHECK ("gst_rate_bps" BETWEEN 0 AND 10000
         AND "default_commission_bps" BETWEEN 0 AND 10000
         AND "pro_commission_bps" BETWEEN 0 AND 10000
         AND "default_mentor_payout_bps" BETWEEN 0 AND 10000
         AND "refund_consumption_cap_bps" BETWEEN 0 AND 10000);
ALTER TABLE "subscription_plans" ADD CONSTRAINT "subscription_plans_bps_range"
  CHECK ("capstone_discount_bps" BETWEEN 0 AND 10000
         AND "ala_carte_discount_bps" BETWEEN 0 AND 10000
         AND ("creator_commission_bps" IS NULL OR "creator_commission_bps" BETWEEN 0 AND 10000));
ALTER TABLE "project_tier_settings" ADD CONSTRAINT "project_tier_settings_bps_range"
  CHECK ("mentor_attributable_bps" BETWEEN 0 AND 10000);

-- Exactly one settings row.
ALTER TABLE "platform_settings" ADD CONSTRAINT "platform_settings_single_row" CHECK ("id" = 1);

-- ─── 4. Full-text search (src/lib/catalog.ts searchPublishedCourseIds / searchPublishedProjectIds) ───

CREATE INDEX "courses_fts_idx" ON "courses" USING GIN (
  to_tsvector('english', coalesce("title", '') || ' ' || coalesce("subtitle", ''))
);
CREATE INDEX "projects_fts_idx" ON "projects" USING GIN (
  to_tsvector('english', coalesce("title", '') || ' ' || coalesce("summary", ''))
);

-- ─── 5. Double-entry ledger ──────────────────────────────────────────────────────────────────────

-- A transaction balances (Σ debit = Σ credit), has at least two entries, and every entry's account is in
-- the transaction's currency. Checked at COMMIT, so a transaction and its entries are written together.
CREATE FUNCTION ledger_assert_transaction_balanced(txn_id uuid) RETURNS void
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  entry_count int;
  debit_total bigint;
  credit_total bigint;
  currency_mismatches int;
BEGIN
  SELECT count(e."id"),
         coalesce(sum(CASE WHEN e."direction" = 'DEBIT'  THEN e."amount_minor" END), 0),
         coalesce(sum(CASE WHEN e."direction" = 'CREDIT' THEN e."amount_minor" END), 0),
         count(*) FILTER (WHERE a."currency" <> t."currency")
    INTO entry_count, debit_total, credit_total, currency_mismatches
    FROM "ledger_transactions" t
    LEFT JOIN "ledger_entries" e ON e."transaction_id" = t."id"
    LEFT JOIN "ledger_accounts" a ON a."id" = e."account_id"
   WHERE t."id" = txn_id;

  IF entry_count < 2 THEN
    RAISE EXCEPTION 'ledger transaction % has % entries; at least 2 are required', txn_id, entry_count
      USING ERRCODE = 'check_violation';
  END IF;
  IF debit_total <> credit_total THEN
    RAISE EXCEPTION 'ledger transaction % is unbalanced: debits % <> credits %', txn_id, debit_total, credit_total
      USING ERRCODE = 'check_violation';
  END IF;
  IF currency_mismatches > 0 THEN
    RAISE EXCEPTION 'ledger transaction % posts to an account in another currency', txn_id
      USING ERRCODE = 'check_violation';
  END IF;
END $$;

CREATE FUNCTION ledger_transactions_check_balanced() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM ledger_assert_transaction_balanced(NEW."id");
  RETURN NULL;
END $$;

CREATE FUNCTION ledger_entries_check_balanced() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM ledger_assert_transaction_balanced(NEW."transaction_id");
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER "ledger_txn_balanced"
  AFTER INSERT ON "ledger_transactions"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION ledger_transactions_check_balanced();

CREATE CONSTRAINT TRIGGER "ledger_entry_balanced"
  AFTER INSERT ON "ledger_entries"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION ledger_entries_check_balanced();

-- Entries are written only in the database transaction that inserted their header; otherwise a later
-- transaction could add a balanced pair to a committed transaction and pass the check above. Inserting a
-- header records its id in a transaction-local setting, which COMMIT and ROLLBACK clear and ROLLBACK TO
-- SAVEPOINT restores, so the rule holds across savepoints. postedAt is not used: callers may set it.
CREATE FUNCTION ledger_transactions_mark_open() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM set_config('elluminar.ledger_open_transactions',
    coalesce(current_setting('elluminar.ledger_open_transactions', true), '') || NEW."id"::text || ',', true);
  RETURN NULL;
END $$;

CREATE FUNCTION ledger_entries_require_open_transaction() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF position(NEW."transaction_id"::text || ',' IN
              coalesce(current_setting('elluminar.ledger_open_transactions', true), '')) = 0 THEN
    RAISE EXCEPTION 'ledger transaction % is not open in this database transaction: entries are written only with their transaction',
      NEW."transaction_id"
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "ledger_transactions_mark_open"
  AFTER INSERT ON "ledger_transactions"
  FOR EACH ROW EXECUTE FUNCTION ledger_transactions_mark_open();
CREATE TRIGGER "ledger_entries_open_transaction_only"
  BEFORE INSERT ON "ledger_entries"
  FOR EACH ROW EXECUTE FUNCTION ledger_entries_require_open_transaction();

-- Ledger and audit rows are immutable: a correction is a new transaction or a new audit row. A ledger
-- account keeps its owner, kind and currency for life, and is never deleted.
CREATE FUNCTION reject_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION '% on % is not allowed: rows are append-only', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END $$;

CREATE TRIGGER "ledger_transactions_immutable"
  BEFORE UPDATE OR DELETE ON "ledger_transactions"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER "ledger_entries_immutable"
  BEFORE UPDATE OR DELETE ON "ledger_entries"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER "ledger_accounts_identity_immutable"
  BEFORE UPDATE OF "owner_kind", "kind", "currency", "organization_id", "mentor_profile_id", "user_id"
         OR DELETE ON "ledger_accounts"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER "audit_logs_immutable"
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER "audit_log_changes_immutable"
  BEFORE UPDATE OR DELETE ON "audit_log_changes"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

-- ─── 6. Reference rows the money path cannot run without ─────────────────────────────────────────

-- Fulfilment throws after capture if the INV series is missing.
INSERT INTO "invoice_series" ("id", "series", "next_number", "updated_at") VALUES
  (gen_random_uuid(), 'INV', 1, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'CN',  1, CURRENT_TIMESTAMP)
ON CONFLICT ("series") DO NOTHING;

-- ─── 7. Close Supabase's Data API over this schema ───────────────────────────────────────────────

-- The application reads and writes through Prisma as the table owner, which row-level security does
-- not restrict unless forced. Enabling RLS with NO policies denies the API roles everything.
-- Do not add FORCE ROW LEVEL SECURITY without adding policies.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.tablename);
  END LOOP;
END $$;

-- Functions are executable by PUBLIC by default; only the owner (the application) needs them. The
-- default-privileges change has no schema clause because a per-schema REVOKE cannot remove a global default.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- The API roles exist on Supabase only (CI creates them so this block runs there). service_role bypasses
-- row-level security; the application uses its key for Storage only (src/lib/storage.ts), never for tables.
DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', role_name);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', role_name);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM %I', role_name);
      -- Tables created by later migrations must start closed too.
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', role_name);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', role_name);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %I', role_name);
    END IF;
  END LOOP;
END $$;
