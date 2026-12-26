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
CREATE TYPE "EnrollmentGrantSource" AS ENUM ('PURCHASE', 'SUBSCRIPTION', 'ORG_LICENSE', 'PROGRAM', 'FREE', 'ADMIN_GRANT');

-- CreateEnum
CREATE TYPE "EnrollmentGrantEndReason" AS ENUM ('REFUNDED', 'SUBSCRIPTION_ENDED', 'SEAT_REVOKED', 'LICENSE_ENDED', 'STAFF_REVOKED');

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
CREATE TYPE "ProjectReviewStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ReviewDecision" AS ENUM ('APPROVED', 'CHANGES_REQUESTED', 'PASS', 'FAIL');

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
CREATE TYPE "InvoiceKind" AS ENUM ('INVOICE', 'TAX_INVOICE', 'CREDIT_NOTE');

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

-- CreateEnum
CREATE TYPE "ConsentPurpose" AS ENUM ('TERMS_OF_USE', 'PRIVACY_NOTICE', 'SESSION_RECORDING', 'SESSION_REPLAY', 'MARKETING_EMAIL');

-- CreateEnum
CREATE TYPE "ConsentDecision" AS ENUM ('GRANTED', 'DECLINED', 'WITHDRAWN');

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
    "adult_confirmed_at" TIMESTAMPTZ(3),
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
    "state_code" TEXT,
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
    "archived_at" TIMESTAMPTZ(3),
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
    "archived_at" TIMESTAMPTZ(3),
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
    "activated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(3),
    "progress_bps" INTEGER NOT NULL DEFAULT 0,
    "last_activity_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "enrollment_grants" (
    "id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "source" "EnrollmentGrantSource" NOT NULL,
    "order_item_id" UUID,
    "subscription_id" UUID,
    "org_license_id" UUID,
    "program_enrollment_id" UUID,
    "granted_by_id" UUID,
    "starts_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "revoke_reason" "EnrollmentGrantEndReason",
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "enrollment_grants_pkey" PRIMARY KEY ("id")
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
    "org_license_id" UUID,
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
    "checkpoint_fee_minor" BIGINT NOT NULL,
    "final_fee_minor" BIGINT NOT NULL,
    "defense_fee_minor" BIGINT,
    "fee_currency" TEXT NOT NULL DEFAULT 'INR',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "mentor_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "milestone_submissions" (
    "id" UUID NOT NULL,
    "project_instance_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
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
    "mentor_assignment_id" UUID,
    "live_session_id" UUID,
    "supersedes_review_id" UUID,
    "second_mark_of_id" UUID,
    "status" "ProjectReviewStatus" NOT NULL DEFAULT 'PENDING',
    "decision" "ReviewDecision",
    "overall_score_bps" INTEGER,
    "summary" TEXT,
    "minutes_spent" INTEGER,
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
    "mode" "ProviderMode",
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
    "mode" "ProviderMode",
    "provider_sub_ref" TEXT,
    "origin_order_item_id" UUID,
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'INCOMPLETE',
    "billing_state_code" TEXT,
    "billing_gstin" TEXT,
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
    "kind" "InvoiceKind" NOT NULL,
    "order_id" UUID,
    "subscription_id" UUID,
    "org_license_id" UUID,
    "payment_id" UUID,
    "refund_id" UUID,
    "corrects_invoice_id" UUID,
    "number" TEXT NOT NULL,
    "series" TEXT NOT NULL DEFAULT 'INV',
    "issued_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "seller_legal_name" TEXT NOT NULL,
    "seller_address" TEXT NOT NULL,
    "seller_cin" TEXT NOT NULL,
    "seller_email" TEXT NOT NULL,
    "seller_phone" TEXT NOT NULL,
    "seller_website" TEXT NOT NULL,
    "seller_gstin" TEXT,
    "seller_state_code" TEXT,
    "buyer_name" TEXT NOT NULL,
    "buyer_address" TEXT,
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
    "financial_year" INTEGER NOT NULL,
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
    "project_review_id" UUID,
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
    "confirmed_value_minor" BIGINT,
    "credit_allowance_minor" BIGINT NOT NULL DEFAULT 0,
    "activated_at" TIMESTAMPTZ(3),
    "activation_override_reason" TEXT,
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
    "holder_name" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "issuer_name" TEXT NOT NULL,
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
    "mode" "ProviderMode",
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
    "entity_id" TEXT NOT NULL,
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
CREATE TABLE "audit_request_contexts" (
    "audit_log_id" UUID NOT NULL,
    "ip" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_request_contexts_pkey" PRIMARY KEY ("audit_log_id")
);

-- CreateTable
CREATE TABLE "notice_versions" (
    "id" UUID NOT NULL,
    "purpose" "ConsentPurpose" NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'en',
    "version" INTEGER NOT NULL,
    "body" TEXT NOT NULL,
    "published_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notice_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "consent_records" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "purpose" "ConsentPurpose" NOT NULL,
    "notice_version_id" UUID NOT NULL,
    "decision" "ConsentDecision" NOT NULL,
    "live_session_id" UUID,
    "recorded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "consent_records_pkey" PRIMARY KEY ("id")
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
    "prices_include_tax" BOOLEAN NOT NULL DEFAULT true,
    "default_refund_window_days" INTEGER NOT NULL,
    "refund_consumption_cap_bps" INTEGER NOT NULL,
    "gst_registered" BOOLEAN NOT NULL DEFAULT false,
    "seller_legal_name" TEXT,
    "seller_address" TEXT,
    "seller_cin" TEXT,
    "seller_email" TEXT,
    "seller_phone" TEXT,
    "seller_website" TEXT,
    "seller_gstin" TEXT,
    "seller_state_code" TEXT,
    "seller_sac_code" TEXT,
    "gst_turnover_limit_minor" BIGINT NOT NULL DEFAULT 200000000,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "platform_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_tier_settings" (
    "tier" "ProjectTier" NOT NULL,
    "review_sla_hours" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "project_tier_settings_pkey" PRIMARY KEY ("tier")
);

-- CreateTable
CREATE TABLE "mentor_fee_rates" (
    "tier" "ProjectTier" NOT NULL,
    "review_kind" "ProjectReviewKind" NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "mentor_fee_rates_pkey" PRIMARY KEY ("tier","review_kind")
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
CREATE INDEX "lessons_video_asset_id_idx" ON "lessons"("video_asset_id");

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
CREATE INDEX "enrollments_course_id_idx" ON "enrollments"("course_id");

-- CreateIndex
CREATE INDEX "enrollments_cohort_id_idx" ON "enrollments"("cohort_id");

-- CreateIndex
CREATE INDEX "enrollments_organization_id_course_id_idx" ON "enrollments"("organization_id", "course_id");

-- CreateIndex
CREATE UNIQUE INDEX "enrollments_user_id_course_id_cohort_id_key" ON "enrollments"("user_id", "course_id", "cohort_id");

-- CreateIndex
CREATE UNIQUE INDEX "enrollments_user_id_course_id_id_key" ON "enrollments"("user_id", "course_id", "id");

-- CreateIndex
CREATE INDEX "enrollment_grants_enrollment_id_revoked_at_idx" ON "enrollment_grants"("enrollment_id", "revoked_at");

-- CreateIndex
CREATE INDEX "enrollment_grants_order_item_id_idx" ON "enrollment_grants"("order_item_id");

-- CreateIndex
CREATE INDEX "enrollment_grants_subscription_id_idx" ON "enrollment_grants"("subscription_id");

-- CreateIndex
CREATE INDEX "enrollment_grants_org_license_id_idx" ON "enrollment_grants"("org_license_id");

-- CreateIndex
CREATE INDEX "enrollment_grants_program_enrollment_id_idx" ON "enrollment_grants"("program_enrollment_id");

-- CreateIndex
CREATE INDEX "enrollment_grants_granted_by_id_idx" ON "enrollment_grants"("granted_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "enrollment_grants_open_order_item_key" ON "enrollment_grants"("order_item_id") WHERE (order_item_id IS NOT NULL AND revoked_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "enrollment_grants_open_subscription_key" ON "enrollment_grants"("enrollment_id", "subscription_id") WHERE (subscription_id IS NOT NULL AND revoked_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "enrollment_grants_open_license_key" ON "enrollment_grants"("enrollment_id", "org_license_id") WHERE (source = 'ORG_LICENSE' AND revoked_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "enrollment_grants_open_program_key" ON "enrollment_grants"("enrollment_id", "program_enrollment_id") WHERE (program_enrollment_id IS NOT NULL AND revoked_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "enrollment_grants_open_unreferenced_key" ON "enrollment_grants"("enrollment_id", "source") WHERE ((source = 'FREE' OR source = 'ADMIN_GRANT') AND revoked_at IS NULL);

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
CREATE INDEX "live_sessions_program_cohort_id_idx" ON "live_sessions"("program_cohort_id");

-- CreateIndex
CREATE INDEX "live_sessions_host_user_id_idx" ON "live_sessions"("host_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "live_sessions_project_instance_id_id_key" ON "live_sessions"("project_instance_id", "id");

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
CREATE UNIQUE INDEX "milestones_project_id_id_key" ON "milestones"("project_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "milestone_deliverables_milestone_id_position_key" ON "milestone_deliverables"("milestone_id", "position");

-- CreateIndex
CREATE INDEX "project_instances_project_id_status_idx" ON "project_instances"("project_id", "status");

-- CreateIndex
CREATE INDEX "project_instances_user_id_status_idx" ON "project_instances"("user_id", "status");

-- CreateIndex
CREATE INDEX "project_instances_org_license_id_idx" ON "project_instances"("org_license_id");

-- CreateIndex
CREATE INDEX "project_instances_subscription_credit_id_idx" ON "project_instances"("subscription_credit_id");

-- CreateIndex
CREATE INDEX "project_instances_program_enrollment_id_idx" ON "project_instances"("program_enrollment_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_instances_one_per_order_item_key" ON "project_instances"("order_item_id") WHERE (order_item_id IS NOT NULL);

-- CreateIndex
CREATE UNIQUE INDEX "project_instances_one_per_program_project_key" ON "project_instances"("program_enrollment_id", "project_id") WHERE (program_enrollment_id IS NOT NULL AND status <> 'WITHDRAWN');

-- CreateIndex
CREATE UNIQUE INDEX "project_instances_organization_id_id_key" ON "project_instances"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "project_instances_project_id_id_key" ON "project_instances"("project_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "project_instances_user_id_id_key" ON "project_instances"("user_id", "id");

-- CreateIndex
CREATE INDEX "mentor_assignments_project_instance_id_idx" ON "mentor_assignments"("project_instance_id");

-- CreateIndex
CREATE INDEX "mentor_assignments_mentor_profile_id_unassigned_at_idx" ON "mentor_assignments"("mentor_profile_id", "unassigned_at");

-- CreateIndex
CREATE UNIQUE INDEX "mentor_assignments_project_instance_id_id_key" ON "mentor_assignments"("project_instance_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "mentor_assignments_one_active_primary_key" ON "mentor_assignments"("project_instance_id") WHERE (role = 'PRIMARY' AND unassigned_at IS NULL);

-- CreateIndex
CREATE INDEX "milestone_submissions_status_idx" ON "milestone_submissions"("status");

-- CreateIndex
CREATE INDEX "milestone_submissions_milestone_id_idx" ON "milestone_submissions"("milestone_id");

-- CreateIndex
CREATE UNIQUE INDEX "milestone_submissions_project_instance_id_milestone_id_atte_key" ON "milestone_submissions"("project_instance_id", "milestone_id", "attempt_no");

-- CreateIndex
CREATE UNIQUE INDEX "milestone_submissions_project_instance_id_id_key" ON "milestone_submissions"("project_instance_id", "id");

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
CREATE INDEX "project_reviews_milestone_submission_id_idx" ON "project_reviews"("milestone_submission_id");

-- CreateIndex
CREATE INDEX "project_reviews_mentor_assignment_id_idx" ON "project_reviews"("mentor_assignment_id");

-- CreateIndex
CREATE INDEX "project_reviews_live_session_id_idx" ON "project_reviews"("live_session_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_reviews_one_original_verdict_key" ON "project_reviews"("project_instance_id", "kind") WHERE ((kind = 'MENTOR_FINAL' OR kind = 'DEFENSE') AND status = 'COMPLETED' AND supersedes_review_id IS NULL AND second_mark_of_id IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "project_reviews_project_instance_id_kind_id_key" ON "project_reviews"("project_instance_id", "kind", "id");

-- CreateIndex
CREATE UNIQUE INDEX "project_reviews_superseded_once_key" ON "project_reviews"("project_instance_id", "kind", "supersedes_review_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_reviews_second_marked_once_key" ON "project_reviews"("project_instance_id", "kind", "second_mark_of_id");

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
CREATE INDEX "order_items_course_id_idx" ON "order_items"("course_id");

-- CreateIndex
CREATE INDEX "order_items_cohort_id_idx" ON "order_items"("cohort_id");

-- CreateIndex
CREATE INDEX "order_items_project_id_idx" ON "order_items"("project_id");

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
CREATE INDEX "refunds_order_item_id_idx" ON "refunds"("order_item_id");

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
CREATE INDEX "invoices_order_id_idx" ON "invoices"("order_id");

-- CreateIndex
CREATE INDEX "invoices_subscription_id_idx" ON "invoices"("subscription_id");

-- CreateIndex
CREATE INDEX "invoices_org_license_id_idx" ON "invoices"("org_license_id");

-- CreateIndex
CREATE INDEX "invoices_pdf_asset_id_idx" ON "invoices"("pdf_asset_id");

-- CreateIndex
CREATE INDEX "invoices_corrects_invoice_id_idx" ON "invoices"("corrects_invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_one_per_payment_key" ON "invoices"("payment_id") WHERE (payment_id IS NOT NULL AND (kind = 'INVOICE' OR kind = 'TAX_INVOICE'));

-- CreateIndex
CREATE UNIQUE INDEX "invoices_one_per_order_key" ON "invoices"("order_id") WHERE (order_id IS NOT NULL AND (kind = 'INVOICE' OR kind = 'TAX_INVOICE'));

-- CreateIndex
CREATE UNIQUE INDEX "invoices_credit_per_refund_key" ON "invoices"("refund_id") WHERE (kind = 'CREDIT_NOTE');

-- CreateIndex
CREATE UNIQUE INDEX "invoice_lines_invoice_id_position_key" ON "invoice_lines"("invoice_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_series_series_financial_year_key" ON "invoice_series"("series", "financial_year");

-- CreateIndex
CREATE INDEX "ledger_accounts_owner_kind_kind_currency_idx" ON "ledger_accounts"("owner_kind", "kind", "currency");

-- CreateIndex
CREATE INDEX "ledger_accounts_organization_id_idx" ON "ledger_accounts"("organization_id");

-- CreateIndex
CREATE INDEX "ledger_accounts_mentor_profile_id_idx" ON "ledger_accounts"("mentor_profile_id");

-- CreateIndex
CREATE INDEX "ledger_accounts_user_id_idx" ON "ledger_accounts"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_accounts_id_currency_key" ON "ledger_accounts"("id", "currency");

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
CREATE UNIQUE INDEX "ledger_transactions_one_mentor_fee_per_review_key" ON "ledger_transactions"("project_review_id") WHERE (kind = 'MENTOR_FEE');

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
CREATE UNIQUE INDEX "payouts_account_id_provider_ref_key" ON "payouts"("account_id", "provider_ref");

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
CREATE INDEX "license_consumptions_project_instance_id_idx" ON "license_consumptions"("project_instance_id");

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
CREATE UNIQUE INDEX "program_enrollments_user_id_id_key" ON "program_enrollments"("user_id", "id");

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
CREATE INDEX "credentials_project_instance_id_idx" ON "credentials"("project_instance_id");

-- CreateIndex
CREATE INDEX "credentials_program_enrollment_id_idx" ON "credentials"("program_enrollment_id");

-- CreateIndex
CREATE INDEX "credentials_pdf_asset_id_idx" ON "credentials"("pdf_asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "credentials_one_per_course_key" ON "credentials"("user_id", "course_id") WHERE (kind = 'COURSE' AND revoked_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "credentials_one_per_project_instance_key" ON "credentials"("project_instance_id") WHERE (kind = 'PROJECT' AND revoked_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "credentials_one_per_program_enrollment_key" ON "credentials"("program_enrollment_id") WHERE (kind = 'PROGRAM' AND revoked_at IS NULL);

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
CREATE INDEX "discussion_threads_project_instance_id_idx" ON "discussion_threads"("project_instance_id");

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
CREATE UNIQUE INDEX "video_assets_organization_id_id_key" ON "video_assets"("organization_id", "id");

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
CREATE INDEX "audit_request_contexts_created_at_idx" ON "audit_request_contexts"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "notice_versions_purpose_language_version_key" ON "notice_versions"("purpose", "language", "version");

-- CreateIndex
CREATE UNIQUE INDEX "notice_versions_purpose_id_key" ON "notice_versions"("purpose", "id");

-- CreateIndex
CREATE INDEX "consent_records_user_id_purpose_live_session_id_recorded_at_idx" ON "consent_records"("user_id", "purpose", "live_session_id", "recorded_at");

-- CreateIndex
CREATE INDEX "consent_records_notice_version_id_idx" ON "consent_records"("notice_version_id");

-- CreateIndex
CREATE INDEX "consent_records_live_session_id_idx" ON "consent_records"("live_session_id");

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
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_organization_id_video_asset_id_fkey" FOREIGN KEY ("organization_id", "video_asset_id") REFERENCES "video_assets"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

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
ALTER TABLE "enrollment_grants" ADD CONSTRAINT "enrollment_grants_enrollment_id_fkey" FOREIGN KEY ("enrollment_id") REFERENCES "enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollment_grants" ADD CONSTRAINT "enrollment_grants_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollment_grants" ADD CONSTRAINT "enrollment_grants_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollment_grants" ADD CONSTRAINT "enrollment_grants_org_license_id_fkey" FOREIGN KEY ("org_license_id") REFERENCES "org_licenses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollment_grants" ADD CONSTRAINT "enrollment_grants_program_enrollment_id_fkey" FOREIGN KEY ("program_enrollment_id") REFERENCES "program_enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollment_grants" ADD CONSTRAINT "enrollment_grants_granted_by_id_fkey" FOREIGN KEY ("granted_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_enrollment_id_fkey" FOREIGN KEY ("enrollment_id") REFERENCES "enrollments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_lesson_id_fkey" FOREIGN KEY ("lesson_id") REFERENCES "lessons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_organization_id_course_id_fkey" FOREIGN KEY ("organization_id", "course_id") REFERENCES "courses"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_course_id_cohort_id_fkey" FOREIGN KEY ("course_id", "cohort_id") REFERENCES "cohorts"("course_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_organization_id_project_instance_id_fkey" FOREIGN KEY ("organization_id", "project_instance_id") REFERENCES "project_instances"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_organization_id_program_cohort_id_fkey" FOREIGN KEY ("organization_id", "program_cohort_id") REFERENCES "program_cohorts"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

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
ALTER TABLE "project_instances" ADD CONSTRAINT "project_instances_org_license_id_fkey" FOREIGN KEY ("org_license_id") REFERENCES "org_licenses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_instances" ADD CONSTRAINT "project_instances_program_enrollment_id_fkey" FOREIGN KEY ("program_enrollment_id") REFERENCES "program_enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mentor_assignments" ADD CONSTRAINT "mentor_assignments_project_instance_id_fkey" FOREIGN KEY ("project_instance_id") REFERENCES "project_instances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mentor_assignments" ADD CONSTRAINT "mentor_assignments_mentor_profile_id_fkey" FOREIGN KEY ("mentor_profile_id") REFERENCES "mentor_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mentor_assignments" ADD CONSTRAINT "mentor_assignments_assigned_by_id_fkey" FOREIGN KEY ("assigned_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "milestone_submissions" ADD CONSTRAINT "milestone_submissions_project_id_project_instance_id_fkey" FOREIGN KEY ("project_id", "project_instance_id") REFERENCES "project_instances"("project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "milestone_submissions" ADD CONSTRAINT "milestone_submissions_project_id_milestone_id_fkey" FOREIGN KEY ("project_id", "milestone_id") REFERENCES "milestones"("project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rubrics" ADD CONSTRAINT "rubrics_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rubric_criteria" ADD CONSTRAINT "rubric_criteria_rubric_id_fkey" FOREIGN KEY ("rubric_id") REFERENCES "rubrics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rubric_levels" ADD CONSTRAINT "rubric_levels_criterion_id_fkey" FOREIGN KEY ("criterion_id") REFERENCES "rubric_criteria"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_reviews" ADD CONSTRAINT "project_reviews_project_instance_id_fkey" FOREIGN KEY ("project_instance_id") REFERENCES "project_instances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_reviews" ADD CONSTRAINT "project_reviews_project_instance_id_milestone_submission_i_fkey" FOREIGN KEY ("project_instance_id", "milestone_submission_id") REFERENCES "milestone_submissions"("project_instance_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_reviews" ADD CONSTRAINT "project_reviews_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_reviews" ADD CONSTRAINT "project_reviews_project_instance_id_mentor_assignment_id_fkey" FOREIGN KEY ("project_instance_id", "mentor_assignment_id") REFERENCES "mentor_assignments"("project_instance_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_reviews" ADD CONSTRAINT "project_reviews_project_instance_id_live_session_id_fkey" FOREIGN KEY ("project_instance_id", "live_session_id") REFERENCES "live_sessions"("project_instance_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_reviews" ADD CONSTRAINT "project_reviews_project_instance_id_kind_supersedes_review_fkey" FOREIGN KEY ("project_instance_id", "kind", "supersedes_review_id") REFERENCES "project_reviews"("project_instance_id", "kind", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_reviews" ADD CONSTRAINT "project_reviews_project_instance_id_kind_second_mark_of_id_fkey" FOREIGN KEY ("project_instance_id", "kind", "second_mark_of_id") REFERENCES "project_reviews"("project_instance_id", "kind", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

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
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_org_license_id_fkey" FOREIGN KEY ("org_license_id") REFERENCES "org_licenses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_refund_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "refunds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_corrects_invoice_id_fkey" FOREIGN KEY ("corrects_invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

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
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_project_review_id_fkey" FOREIGN KEY ("project_review_id") REFERENCES "project_reviews"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "ledger_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_account_id_currency_fkey" FOREIGN KEY ("account_id", "currency") REFERENCES "ledger_accounts"("id", "currency") ON DELETE RESTRICT ON UPDATE CASCADE;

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
ALTER TABLE "credentials" ADD CONSTRAINT "credentials_user_id_course_id_enrollment_id_fkey" FOREIGN KEY ("user_id", "course_id", "enrollment_id") REFERENCES "enrollments"("user_id", "course_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credentials" ADD CONSTRAINT "credentials_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credentials" ADD CONSTRAINT "credentials_user_id_project_instance_id_fkey" FOREIGN KEY ("user_id", "project_instance_id") REFERENCES "project_instances"("user_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credentials" ADD CONSTRAINT "credentials_user_id_program_enrollment_id_fkey" FOREIGN KEY ("user_id", "program_enrollment_id") REFERENCES "program_enrollments"("user_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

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
ALTER TABLE "audit_request_contexts" ADD CONSTRAINT "audit_request_contexts_audit_log_id_fkey" FOREIGN KEY ("audit_log_id") REFERENCES "audit_logs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_purpose_notice_version_id_fkey" FOREIGN KEY ("purpose", "notice_version_id") REFERENCES "notice_versions"("purpose", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_live_session_id_fkey" FOREIGN KEY ("live_session_id") REFERENCES "live_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "feature_flags" ADD CONSTRAINT "feature_flags_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mentor_fee_rates" ADD CONSTRAINT "mentor_fee_rates_tier_fkey" FOREIGN KEY ("tier") REFERENCES "project_tier_settings"("tier") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ═══════════════════════════════════════════════════════════════════════════════════════════════
-- Hand-written invariants
--
-- Everything below is part of the schema contract but cannot be expressed in prisma/schema.prisma:
-- CHECK constraints, expression and NULLS NOT DISTINCT uniques, full-text indexes, ledger and audit
-- triggers, reference rows, row-level security and privileges. tests/integration/schema.test.ts,
-- tests/integration/ledger-immutability.test.ts and tests/integration/data-model.test.ts assert them.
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

-- An access grant carries exactly the reference its source names. A PROGRAM grant may also name the licence
-- whose seat paid for it, so ending the licence ends the grant. Revoking always records why.
ALTER TABLE "enrollment_grants" ADD CONSTRAINT "enrollment_grants_reference_matches_source" CHECK (
  ("source" = 'PURCHASE'     AND "order_item_id"         IS NOT NULL AND num_nonnulls("subscription_id", "org_license_id", "program_enrollment_id", "granted_by_id") = 0) OR
  ("source" = 'SUBSCRIPTION' AND "subscription_id"       IS NOT NULL AND num_nonnulls("order_item_id", "org_license_id", "program_enrollment_id", "granted_by_id") = 0) OR
  ("source" = 'ORG_LICENSE'  AND "org_license_id"        IS NOT NULL AND num_nonnulls("order_item_id", "subscription_id", "program_enrollment_id", "granted_by_id") = 0) OR
  ("source" = 'PROGRAM'      AND "program_enrollment_id" IS NOT NULL AND num_nonnulls("order_item_id", "subscription_id", "granted_by_id") = 0) OR
  ("source" = 'FREE'         AND num_nonnulls("order_item_id", "subscription_id", "org_license_id", "program_enrollment_id", "granted_by_id") = 0) OR
  ("source" = 'ADMIN_GRANT'  AND "granted_by_id"         IS NOT NULL AND num_nonnulls("order_item_id", "subscription_id", "org_license_id", "program_enrollment_id") = 0)
);
ALTER TABLE "enrollment_grants" ADD CONSTRAINT "enrollment_grants_window_and_end" CHECK (
  ("expires_at" IS NULL OR "expires_at" > "starts_at") AND
  ("revoked_at" IS NULL) = ("revoke_reason" IS NULL)
);

-- A project run carries exactly the reference its source names; only a PROGRAM run may name a licence too.
ALTER TABLE "project_instances" ADD CONSTRAINT "project_instances_reference_matches_source" CHECK (
  ("source" = 'PURCHASE'            AND "order_item_id"          IS NOT NULL AND num_nonnulls("subscription_credit_id", "org_license_id", "program_enrollment_id") = 0) OR
  ("source" = 'SUBSCRIPTION_CREDIT' AND "subscription_credit_id" IS NOT NULL AND num_nonnulls("order_item_id", "org_license_id", "program_enrollment_id") = 0) OR
  ("source" = 'ORG_LICENSE'         AND "org_license_id"         IS NOT NULL AND num_nonnulls("order_item_id", "subscription_credit_id", "program_enrollment_id") = 0) OR
  ("source" = 'PROGRAM'             AND "program_enrollment_id"  IS NOT NULL AND num_nonnulls("order_item_id", "subscription_credit_id") = 0) OR
  ("source" = 'ADMIN_GRANT'         AND num_nonnulls("order_item_id", "subscription_credit_id", "org_license_id", "program_enrollment_id") = 0)
);

-- A live session names what it is for, ends after it starts, and an external one has a web link to join.
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_target_matches_purpose" CHECK (
  ("purpose" = 'COHORT_CLASS'      AND "cohort_id" IS NOT NULL AND "course_id" IS NOT NULL AND num_nonnulls("project_instance_id", "program_cohort_id") = 0) OR
  ("purpose" = 'MENTOR_CHECKPOINT' AND "project_instance_id" IS NOT NULL AND num_nonnulls("course_id", "cohort_id", "program_cohort_id") = 0) OR
  ("purpose" = 'DEFENSE'           AND "project_instance_id" IS NOT NULL AND num_nonnulls("course_id", "cohort_id", "program_cohort_id") = 0) OR
  ("purpose" = 'PROGRAM_SESSION'   AND "program_cohort_id" IS NOT NULL AND num_nonnulls("course_id", "cohort_id", "project_instance_id") = 0)
);
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_ends_after_start"
  CHECK ("scheduled_end_at" > "scheduled_start_at");
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_join_link" CHECK (
  ("join_url" IS NULL OR "join_url" ~* '^https?://') AND
  ("provider" <> 'EXTERNAL_LINK' OR "join_url" IS NOT NULL)
);

-- A review has a decision exactly when it is completed, and only one its kind allows. A completed human review
-- names its reviewer and the assignment it was done under; a completed defense names the session it was held in.
ALTER TABLE "project_reviews" ADD CONSTRAINT "project_reviews_decision_matches_kind_and_status" CHECK (
  ("status" =  'COMPLETED' AND "completed_at" IS NOT NULL AND "decision" IS NOT NULL AND (
    ("kind" IN ('AI_FIRST_PASS', 'MENTOR_CHECKPOINT') AND "decision" IN ('APPROVED', 'CHANGES_REQUESTED')) OR
    ("kind" IN ('MENTOR_FINAL', 'DEFENSE')            AND "decision" IN ('PASS', 'FAIL'))
  )) OR
  ("status" <> 'COMPLETED' AND "completed_at" IS NULL AND "decision" IS NULL)
);
ALTER TABLE "project_reviews" ADD CONSTRAINT "project_reviews_completed_by_a_mentor" CHECK (
  "status" <> 'COMPLETED' OR "kind" = 'AI_FIRST_PASS' OR num_nonnulls("reviewer_id", "mentor_assignment_id") = 2
);
ALTER TABLE "project_reviews" ADD CONSTRAINT "project_reviews_defense_has_session" CHECK (
  ("live_session_id" IS NULL OR "kind" = 'DEFENSE') AND
  ("status" <> 'COMPLETED' OR "kind" <> 'DEFENSE' OR "live_session_id" IS NOT NULL)
);
ALTER TABLE "project_reviews" ADD CONSTRAINT "project_reviews_links_valid" CHECK (
  num_nonnulls("supersedes_review_id", "second_mark_of_id") <= 1 AND
  "supersedes_review_id" IS DISTINCT FROM "id" AND "second_mark_of_id" IS DISTINCT FROM "id" AND
  ("kind" <> 'AI_FIRST_PASS' OR num_nonnulls("supersedes_review_id", "second_mark_of_id", "mentor_assignment_id") = 0) AND
  ("minutes_spent" IS NULL OR "minutes_spent" > 0)
);

-- Money that moved through the gateway says in which account, test or live; a manual or free row has none.
ALTER TABLE "payments" ADD CONSTRAINT "payments_mode_matches_provider"
  CHECK (("provider" = 'RAZORPAY') = ("mode" IS NOT NULL));
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_mode_matches_provider"
  CHECK (("provider" = 'RAZORPAY') = ("mode" IS NOT NULL));
ALTER TABLE "webhook_events" ADD CONSTRAINT "webhook_events_mode_matches_provider"
  CHECK (("provider" = 'RAZORPAY') = ("mode" IS NOT NULL));

-- An invoice is for exactly one order, subscription or licence. A credit note always answers a refund.
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_exactly_one_target"
  CHECK (num_nonnulls("order_id", "subscription_id", "org_license_id") = 1);
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_refund_matches_kind"
  CHECK (("kind" = 'CREDIT_NOTE') = ("refund_id" IS NOT NULL) AND
         ("kind" = 'CREDIT_NOTE') = ("corrects_invoice_id" IS NOT NULL));

-- A mentor fee pays for one review; no other posting names one.
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_mentor_fee_has_review"
  CHECK ("kind" <> 'MENTOR_FEE' OR "project_review_id" IS NOT NULL);
ALTER TABLE "mentor_fee_rates" ADD CONSTRAINT "mentor_fee_rates_human_reviews_only"
  CHECK ("review_kind" <> 'AI_FIRST_PASS');

-- A paid payout carries the bank reference it was paid under, without stray spaces that would defeat its unique.
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_reference_present" CHECK (
  ("status" <> 'PAID' OR "provider_ref" IS NOT NULL) AND
  ("provider_ref" IS NULL OR ("provider_ref" <> '' AND "provider_ref" = btrim("provider_ref")))
);

-- Recording consent is per session; every other purpose is not.
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_session_matches_purpose"
  CHECK (("purpose" = 'SESSION_RECORDING') = ("live_session_id" IS NOT NULL));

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
-- Prices include tax, so tax is inside the total, never added to it.
ALTER TABLE "orders" ADD CONSTRAINT "orders_total_adds_up"
  CHECK ("total_minor" = "subtotal_minor" - "discount_minor" AND "tax_minor" <= "total_minor");
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_total_adds_up" CHECK (
  "total_minor" = "unit_amount_minor" * "quantity" - "discount_minor" AND "tax_minor" <= "total_minor"
  AND ("platform_fee_minor" IS NULL OR "seller_earnings_minor" IS NULL
       OR "platform_fee_minor" + "seller_earnings_minor" = "total_minor" - "tax_minor")
);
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
  CHECK ("seats" >= 0 AND ("contract_value_minor" IS NULL OR "contract_value_minor" >= 0) AND "ends_at" > "starts_at"
         AND ("confirmed_value_minor" IS NULL OR "confirmed_value_minor" > 0) AND "credit_allowance_minor" >= 0);
ALTER TABLE "mentor_fee_rates" ADD CONSTRAINT "mentor_fee_rates_amount_positive" CHECK ("amount_minor" > 0);
ALTER TABLE "mentor_assignments" ADD CONSTRAINT "mentor_assignments_fees_positive"
  CHECK ("checkpoint_fee_minor" > 0 AND "final_fee_minor" > 0 AND ("defense_fee_minor" IS NULL OR "defense_fee_minor" > 0));
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_amount_positive" CHECK ("amount_minor" > 0);
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_amount_positive" CHECK ("amount_minor" > 0);
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_amounts_nonnegative"
  CHECK ("taxable_minor" >= 0 AND "cgst_minor" >= 0 AND "sgst_minor" >= 0 AND "igst_minor" >= 0 AND "total_minor" >= 0);
-- A supplier without a GSTIN charges no tax and issues no tax invoice. One with a GSTIN states its service code and
-- both states: CGST and SGST within one state, IGST between two.
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_tax_matches_supplier" CHECK (
  "total_minor" = "taxable_minor" + "cgst_minor" + "sgst_minor" + "igst_minor" AND
  CASE WHEN "seller_gstin" IS NULL THEN
    "kind" <> 'TAX_INVOICE' AND "cgst_minor" = 0 AND "sgst_minor" = 0 AND "igst_minor" = 0
  ELSE
    "kind" <> 'INVOICE' AND
    num_nulls("seller_state_code", "place_of_supply_state_code", "sac_code") = 0 AND
    (("seller_state_code" = "place_of_supply_state_code" AND "igst_minor" = 0) OR
     ("seller_state_code" <> "place_of_supply_state_code" AND "cgst_minor" = 0 AND "sgst_minor" = 0))
  END
);
-- CGST Rule 46(b): at most 16 characters.
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_number_length" CHECK (char_length("number") BETWEEN 1 AND 16);
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_amounts_nonnegative"
  CHECK ("taxable_minor" >= 0 AND "tax_minor" >= 0 AND "total_minor" >= 0 AND "quantity" > 0);
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_quantity_positive" CHECK ("quantity" > 0);

-- Currency codes are upper-case ISO 4217, so 'inr' cannot open a second set of ledger accounts.
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "prices" ADD CONSTRAINT "prices_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "orders" ADD CONSTRAINT "orders_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "payments" ADD CONSTRAINT "payments_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');

ALTER TABLE "mentor_assignments" ADD CONSTRAINT "mentor_assignments_currency_format" CHECK ("fee_currency" ~ '^[A-Z]{3}$');
ALTER TABLE "mentor_fee_rates" ADD CONSTRAINT "mentor_fee_rates_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');

-- GST state codes are two digits, and a GSTIN starts with its state's.
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_gst_format" CHECK (
  ("state_code" IS NULL OR "state_code" ~ '^[0-9]{2}$') AND
  ("gstin" IS NULL OR "gstin" ~ '^[0-9]{2}[0-9A-Z]{13}$') AND
  ("gstin" IS NULL OR "state_code" IS NULL OR left("gstin", 2) = "state_code")
);
ALTER TABLE "orders" ADD CONSTRAINT "orders_gst_format" CHECK (
  ("billing_state_code" IS NULL OR "billing_state_code" ~ '^[0-9]{2}$') AND
  ("place_of_supply_state_code" IS NULL OR "place_of_supply_state_code" ~ '^[0-9]{2}$') AND
  ("billing_gstin" IS NULL OR "billing_gstin" ~ '^[0-9]{2}[0-9A-Z]{13}$')
);
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_gst_format" CHECK (
  ("billing_state_code" IS NULL OR "billing_state_code" ~ '^[0-9]{2}$') AND
  ("billing_gstin" IS NULL OR "billing_gstin" ~ '^[0-9]{2}[0-9A-Z]{13}$')
);
ALTER TABLE "platform_settings" ADD CONSTRAINT "platform_settings_gst_format" CHECK (
  ("seller_state_code" IS NULL OR "seller_state_code" ~ '^[0-9]{2}$') AND
  ("seller_gstin" IS NULL OR "seller_gstin" ~ '^[0-9]{2}[0-9A-Z]{13}$') AND
  ("seller_gstin" IS NULL OR "seller_state_code" IS NULL OR left("seller_gstin", 2) = "seller_state_code")
);
-- Tax cannot be switched on before everything a tax invoice says about the supplier is on record.
ALTER TABLE "platform_settings" ADD CONSTRAINT "platform_settings_registered_is_complete" CHECK (
  NOT "gst_registered" OR
  num_nulls("seller_legal_name", "seller_address", "seller_gstin", "seller_state_code", "seller_sac_code") = 0
);
ALTER TABLE "platform_settings" ADD CONSTRAINT "platform_settings_turnover_limit_positive"
  CHECK ("gst_turnover_limit_minor" > 0);

-- Basis points are 0..10000.
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_commission_bps_range"
  CHECK ("commission_bps" IS NULL OR "commission_bps" BETWEEN 0 AND 10000);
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
         AND "refund_consumption_cap_bps" BETWEEN 0 AND 10000);
ALTER TABLE "subscription_plans" ADD CONSTRAINT "subscription_plans_bps_range"
  CHECK ("capstone_discount_bps" BETWEEN 0 AND 10000
         AND "ala_carte_discount_bps" BETWEEN 0 AND 10000
         AND ("creator_commission_bps" IS NULL OR "creator_commission_bps" BETWEEN 0 AND 10000));
ALTER TABLE "project_tier_settings" ADD CONSTRAINT "project_tier_settings_sla_positive"
  CHECK ("review_sla_hours" > 0);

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

-- ─── 6. Records that are final once written ──────────────────────────────────────────────────────

-- The text a person was shown and what they answered.
CREATE TRIGGER "notice_versions_immutable"
  BEFORE UPDATE OR DELETE ON "notice_versions"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER "consent_records_immutable"
  BEFORE UPDATE OR DELETE ON "consent_records"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

-- What an access grant is for never changes, a grant is never deleted, and a revoked one stays revoked.
CREATE TRIGGER "enrollment_grants_identity_immutable"
  BEFORE UPDATE OF "enrollment_id", "source", "order_item_id", "subscription_id", "org_license_id",
                   "program_enrollment_id", "granted_by_id", "starts_at" OR DELETE ON "enrollment_grants"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER "enrollment_grants_revoked_is_final"
  BEFORE UPDATE ON "enrollment_grants"
  FOR EACH ROW WHEN (OLD."revoked_at" IS NOT NULL) EXECUTE FUNCTION reject_mutation();

-- An invoice may only gain its payment (when issued before it) and its PDF, each once.
CREATE FUNCTION invoices_guard() RETURNS trigger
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
    IF OLD."pdf_asset_id" IS NULL THEN allowed."pdf_asset_id" := NEW."pdf_asset_id"; END IF;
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
CREATE TRIGGER "invoices_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "invoices"
  FOR EACH ROW EXECUTE FUNCTION invoices_guard();
CREATE TRIGGER "invoice_lines_immutable"
  BEFORE UPDATE OR DELETE ON "invoice_lines"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

-- A completed review is final. An appeal or a second mark points at a completed review; a second mark is someone
-- else's; a defense was held in a DEFENSE session.
CREATE FUNCTION project_reviews_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE target record;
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
  END IF;
  IF NEW."live_session_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "live_sessions" s WHERE s."id" = NEW."live_session_id" AND s."purpose" = 'DEFENSE'
  ) THEN
    RAISE EXCEPTION 'a defense review needs a DEFENSE session' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "project_reviews_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "project_reviews"
  FOR EACH ROW EXECUTE FUNCTION project_reviews_guard();

-- Scores are written before their review completes. The share lock makes a concurrent completion wait.
CREATE FUNCTION rubric_scores_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM (
      SELECT r."status" FROM "project_reviews" r
       WHERE r."id" = CASE WHEN TG_OP = 'INSERT' THEN NEW."project_review_id" ELSE OLD."project_review_id" END
         FOR SHARE
    ) locked WHERE locked."status" = 'COMPLETED'
  ) THEN
    RAISE EXCEPTION '% on the scores of a completed review is not allowed', TG_OP USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER "rubric_scores_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "rubric_scores"
  FOR EACH ROW EXECUTE FUNCTION rubric_scores_guard();

-- Row triggers do not see TRUNCATE, which would empty a table that rejects DELETE.
DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'ledger_transactions', 'ledger_entries', 'ledger_accounts', 'audit_logs', 'audit_log_changes',
    'invoices', 'invoice_lines', 'notice_versions', 'consent_records', 'enrollment_grants',
    'project_reviews', 'rubric_scores'
  ] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation()',
      table_name || '_no_truncate', table_name);
  END LOOP;
END $$;

-- ─── 7. Rules across rows ────────────────────────────────────────────────────────────────────────

-- The live refunds of a payment never exceed it, nor those of an order item its price. The payment's row lock
-- makes two concurrent refunds count each other.
CREATE FUNCTION refunds_within_paid_amount() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  paid record;
  item_total bigint;
  others bigint;
BEGIN
  IF NEW."status" IN ('REJECTED', 'FAILED') THEN RETURN NEW; END IF;
  SELECT p."amount_minor", p."currency" INTO paid FROM "payments" p WHERE p."id" = NEW."payment_id" FOR NO KEY UPDATE;
  IF NEW."currency" IS DISTINCT FROM paid."currency" THEN
    RAISE EXCEPTION 'refund currency % is not the payment currency', NEW."currency" USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(r."amount_minor"), 0) INTO others FROM "refunds" r
   WHERE r."payment_id" = NEW."payment_id" AND r."id" <> NEW."id" AND r."status" NOT IN ('REJECTED', 'FAILED');
  IF others + NEW."amount_minor" > paid."amount_minor" THEN
    RAISE EXCEPTION 'refunds of payment % would exceed the amount paid', NEW."payment_id" USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."order_item_id" IS NOT NULL THEN
    SELECT i."total_minor" INTO item_total FROM "order_items" i WHERE i."id" = NEW."order_item_id";
    IF NEW."amount_minor" > item_total THEN
      RAISE EXCEPTION 'refund exceeds the price of order item %', NEW."order_item_id" USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "refunds_within_paid_amount"
  BEFORE INSERT OR UPDATE OF "amount_minor", "status", "payment_id", "order_item_id", "currency" ON "refunds"
  FOR EACH ROW EXECUTE FUNCTION refunds_within_paid_amount();

-- A project or assignment uses the platform's rubrics (no organization) or its own organization's. A composite
-- foreign key cannot say "or NULL". A rubric never changes owner, so checking the referencing row is enough.
CREATE FUNCTION rubric_owner_allowed() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW."rubric_id" IS NOT NULL AND EXISTS (
    SELECT 1 FROM "rubrics" r WHERE r."id" = NEW."rubric_id"
       AND r."organization_id" IS NOT NULL AND r."organization_id" <> NEW."organization_id"
  ) THEN
    RAISE EXCEPTION 'rubric % belongs to another organization', NEW."rubric_id" USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "projects_rubric_owner"
  BEFORE INSERT OR UPDATE OF "rubric_id", "organization_id" ON "projects"
  FOR EACH ROW EXECUTE FUNCTION rubric_owner_allowed();
CREATE TRIGGER "assignments_rubric_owner"
  BEFORE INSERT OR UPDATE OF "rubric_id", "organization_id" ON "assignments"
  FOR EACH ROW EXECUTE FUNCTION rubric_owner_allowed();
CREATE TRIGGER "rubrics_owner_immutable"
  BEFORE UPDATE OF "organization_id" ON "rubrics"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

-- ─── 8. Close Supabase's Data API over this schema ───────────────────────────────────────────────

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
