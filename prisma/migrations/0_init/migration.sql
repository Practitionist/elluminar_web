-- 0_init: the whole Elluminar schema as one baseline.
-- Part 1 is generated: node scripts/ci/regenerate-init.mts (it runs `prisma migrate diff`, offline).
-- Part 2 ("Hand-written invariants") is maintained by hand; that script keeps it as it is.

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "CommerceItemType" AS ENUM ('COURSE', 'COHORT_SEAT', 'PROJECT', 'PLAN');

-- CreateEnum
CREATE TYPE "BillingInterval" AS ENUM ('MONTHLY', 'ANNUAL');

-- CreateEnum
CREATE TYPE "PublishStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "CatalogVisibility" AS ENUM ('MARKETPLACE', 'STUDIO_PAGE_ONLY', 'PRIVATE');

-- CreateEnum
CREATE TYPE "CourseLevel" AS ENUM ('BEGINNER', 'INTERMEDIATE', 'ADVANCED');

-- CreateEnum
CREATE TYPE "CohortStatus" AS ENUM ('DRAFT', 'OPEN', 'RUNNING', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "MentorLevel" AS ENUM ('ASSOCIATE', 'SENIOR', 'PRINCIPAL');

-- CreateEnum
CREATE TYPE "ProjectTier" AS ENUM ('SPRINT', 'CAPSTONE', 'FLAGSHIP');

-- CreateEnum
CREATE TYPE "PaymentProviderKind" AS ENUM ('RAZORPAY', 'MANUAL', 'FREE');

-- CreateEnum
CREATE TYPE "ProviderMode" AS ENUM ('TEST', 'LIVE');

-- CreateEnum
CREATE TYPE "PlatformRole" AS ENUM ('USER', 'STAFF', 'ADMIN');

-- CreateEnum
CREATE TYPE "OrgType" AS ENUM ('STUDIO', 'COMPANY', 'COLLEGE');

-- CreateEnum
CREATE TYPE "OrgStatus" AS ENUM ('APPLIED', 'IN_REVIEW', 'APPROVED', 'SUSPENDED', 'CLOSED');

-- CreateEnum
CREATE TYPE "OrgSideStatus" AS ENUM ('NONE', 'PENDING', 'APPROVED', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "SocialLinkKind" AS ENUM ('WEBSITE', 'YOUTUBE', 'LINKEDIN', 'X', 'GITHUB', 'INSTAGRAM');

-- CreateEnum
CREATE TYPE "OrganizationRole" AS ENUM ('ORG_OWNER', 'ORG_ADMIN', 'ORG_INSTRUCTOR', 'ORG_STUDENT');

-- CreateEnum
CREATE TYPE "MemberStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'REMOVED');

-- CreateEnum
CREATE TYPE "InvitationStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "ProductType" AS ENUM ('COURSE', 'PROJECT', 'PLAN');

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
CREATE TYPE "LiveProvider" AS ENUM ('EXTERNAL_LINK');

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
CREATE TYPE "ProjectRunStatus" AS ENUM ('PENDING_KICKOFF', 'IN_PROGRESS', 'IN_REVIEW', 'CHANGES_REQUESTED', 'DEFENSE_PENDING', 'PASSED', 'FAILED', 'WITHDRAWN', 'REFUNDED');

-- CreateEnum
CREATE TYPE "KickoffOutcome" AS ENUM ('HELD', 'STUDENT_ABSENT', 'MENTOR_ABSENT');

-- CreateEnum
CREATE TYPE "ProjectRunSource" AS ENUM ('PURCHASE', 'SUBSCRIPTION_CREDIT', 'ORG_LICENSE', 'PROGRAM', 'ADMIN_GRANT');

-- CreateEnum
CREATE TYPE "DayCreditReason" AS ENUM ('LATE_REVIEW', 'NO_MENTOR', 'MISSED_KICKOFF', 'REFUND_HOLD', 'STUDENT_EXTENSION', 'STAFF', 'EXTRA_REVIEW', 'TIME_TO_FIX');

-- CreateEnum
CREATE TYPE "MentorAssignmentRole" AS ENUM ('PRIMARY', 'SECONDARY', 'SHADOW');

-- CreateEnum
CREATE TYPE "StepSubmissionStatus" AS ENUM ('SUBMITTED', 'IN_REVIEW', 'APPROVED', 'CHANGES_REQUESTED');

-- CreateEnum
CREATE TYPE "ProjectReviewKind" AS ENUM ('AI_FIRST_PASS', 'MENTOR_CHECKPOINT', 'MENTOR_FINAL', 'DEFENSE');

-- CreateEnum
CREATE TYPE "ProjectReviewStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ReviewDecision" AS ENUM ('APPROVED', 'CHANGES_REQUESTED', 'PASS', 'FAIL');

-- CreateEnum
CREATE TYPE "AppealStatus" AS ENUM ('OPEN', 'ACCEPTED', 'DECLINED');

-- CreateEnum
CREATE TYPE "MentorStatus" AS ENUM ('APPLIED', 'IN_REVIEW', 'ACTIVE', 'PAUSED', 'SUSPENDED', 'EXITED');

-- CreateEnum
CREATE TYPE "CartStatus" AS ENUM ('ACTIVE', 'CONVERTED', 'ABANDONED', 'MERGED');

-- CreateEnum
CREATE TYPE "DiscountType" AS ENUM ('PERCENT', 'FIXED_AMOUNT');

-- CreateEnum
CREATE TYPE "CouponScopeKind" AS ENUM ('ITEM_TYPE', 'PRODUCT', 'ORGANIZATION');

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('DRAFT', 'PENDING_PAYMENT', 'PAID', 'PARTIALLY_REFUNDED', 'REFUNDED', 'FAILED', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "FulfillmentStatus" AS ENUM ('PENDING', 'FULFILLED', 'REVOKED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CARD', 'UPI', 'NETBANKING', 'EMI', 'WALLET', 'BANK_TRANSFER', 'OTHER');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('CREATED', 'CAPTURED', 'FAILED', 'REFUNDED', 'PARTIALLY_REFUNDED', 'REVERSED');

-- CreateEnum
CREATE TYPE "RefundKind" AS ENUM ('ITEM', 'ORDER', 'PARTIAL');

-- CreateEnum
CREATE TYPE "RefundReason" AS ENUM ('WITHIN_WINDOW', 'PRE_KICKOFF', 'COHORT_CANCELLED', 'GOODWILL', 'DISPUTE', 'FRAUD', 'OTHER', 'MENTOR_MISSED_KICKOFF', 'STARTED_NOT_REVIEWED');

-- CreateEnum
CREATE TYPE "RefundStatus" AS ENUM ('REQUESTED', 'APPROVED', 'REJECTED', 'PROCESSING', 'PROCESSED', 'FAILED');

-- CreateEnum
CREATE TYPE "DisputeStatus" AS ENUM ('OPEN', 'UNDER_REVIEW', 'WON', 'LOST', 'CLOSED');

-- CreateEnum
CREATE TYPE "DisputeStaffReason" AS ENUM ('UNKNOWN_PAYMENT', 'AMOUNT_DIFFERS', 'LICENSE_PAYMENT', 'CLOSED_WITHOUT_RESULT', 'CHANGED_AFTER_DECISION');

-- CreateEnum
CREATE TYPE "DisputeStaffDecision" AS ENUM ('MONEY_KEPT', 'MONEY_RETURNED');

-- CreateEnum
CREATE TYPE "PlanAudience" AS ENUM ('LEARNER', 'CREATOR', 'ENTERPRISE');

-- CreateEnum
CREATE TYPE "SubscriptionStatus" AS ENUM ('TRIALING', 'ACTIVE', 'PAST_DUE', 'PAUSED', 'CANCELLED', 'EXPIRED', 'INCOMPLETE');

-- CreateEnum
CREATE TYPE "CreditType" AS ENUM ('SPRINT_PROJECT', 'FLAGSHIP_PROJECT');

-- CreateEnum
CREATE TYPE "InvoiceKind" AS ENUM ('INVOICE', 'TAX_INVOICE', 'CREDIT_NOTE');

-- CreateEnum
CREATE TYPE "LedgerOwnerKind" AS ENUM ('PLATFORM', 'ORGANIZATION', 'MENTOR', 'USER');

-- CreateEnum
CREATE TYPE "LedgerAccountKind" AS ENUM ('GATEWAY_CLEARING', 'PLATFORM_REVENUE', 'TAX_PAYABLE', 'REFUNDS_PAYABLE', 'EARNINGS_PAYABLE', 'CREDIT', 'TAX_DEDUCTED');

-- CreateEnum
CREATE TYPE "LedgerTransactionKind" AS ENUM ('SALE', 'CONTRACT_PAYMENT', 'CONTRACT_PAYMENT_REVERSAL', 'POOL_REDEMPTION', 'SUBSCRIPTION_SALE', 'REFUND', 'CHARGEBACK', 'MENTOR_FEE', 'PAYOUT', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "LedgerDirection" AS ENUM ('DEBIT', 'CREDIT');

-- CreateEnum
CREATE TYPE "PayoutStatus" AS ENUM ('DRAFT', 'PROCESSING', 'PAID', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PayoutMethod" AS ENUM ('BANK_TRANSFER', 'UPI', 'MANUAL');

-- CreateEnum
CREATE TYPE "ProgramStatus" AS ENUM ('DRAFT', 'ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "LicenseBasis" AS ENUM ('PAID', 'TRIAL');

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
CREATE TYPE "CertificateLayout" AS ENUM ('LANDSCAPE_A4');

-- CreateEnum
CREATE TYPE "CredentialKind" AS ENUM ('COURSE', 'PROJECT', 'PROGRAM');

-- CreateEnum
CREATE TYPE "PortfolioVisibility" AS ENUM ('PUBLIC', 'UNLISTED', 'PRIVATE');

-- CreateEnum
CREATE TYPE "ThreadScopeType" AS ENUM ('COURSE', 'COHORT', 'LESSON', 'PROJECT', 'PROJECT_RUN');

-- CreateEnum
CREATE TYPE "ThreadKind" AS ENUM ('QUESTION', 'DISCUSSION');

-- CreateEnum
CREATE TYPE "ThreadStatus" AS ENUM ('OPEN', 'RESOLVED', 'LOCKED', 'REMOVED');

-- CreateEnum
CREATE TYPE "PostStatus" AS ENUM ('VISIBLE', 'REMOVED', 'FLAGGED');

-- CreateEnum
CREATE TYPE "ChatSide" AS ENUM ('STUDENT', 'TEAM');

-- CreateEnum
CREATE TYPE "ChatReportReason" AS ENUM ('HARASSMENT', 'OFF_PLATFORM', 'SPAM', 'OTHER');

-- CreateEnum
CREATE TYPE "StorageProvider" AS ENUM ('SUPABASE', 'EXTERNAL_URL');

-- CreateEnum
CREATE TYPE "MediaKind" AS ENUM ('IMAGE', 'DOCUMENT', 'VIDEO_SOURCE', 'ARCHIVE', 'CERT_PDF', 'OTHER');

-- CreateEnum
CREATE TYPE "MediaStatus" AS ENUM ('UPLOADING', 'READY', 'FAILED', 'DELETED');

-- CreateEnum
CREATE TYPE "VideoProvider" AS ENUM ('EXTERNAL', 'CLOUDFLARE_STREAM');

-- CreateEnum
CREATE TYPE "VideoFailure" AS ENUM ('NOT_A_VIDEO', 'TOO_LONG', 'DAMAGED', 'MISSING', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "VideoStatus" AS ENUM ('UPLOAD_PENDING', 'UPLOADING', 'PROCESSING', 'READY', 'FAILED');

-- CreateEnum
CREATE TYPE "WebhookProvider" AS ENUM ('RAZORPAY', 'STREAM', 'CLOUDFLARE_STREAM');

-- CreateEnum
CREATE TYPE "WebhookStatus" AS ENUM ('RECEIVED', 'PROCESSING', 'PROCESSED', 'FAILED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "OutboxEmailStatus" AS ENUM ('PENDING', 'SENT', 'HELD', 'EXPIRED', 'FAILED');

-- CreateEnum
CREATE TYPE "NotificationCategory" AS ENUM ('ORDER', 'BILLING', 'REFUND', 'CREDENTIAL', 'PROJECT', 'GRADING', 'MENTOR', 'LIVE', 'DISCUSSION', 'COMPLAINT', 'CONTENT');

-- CreateEnum
CREATE TYPE "ContentDecisionKind" AS ENUM ('SENT_BACK', 'TAKEN_DOWN');

-- CreateEnum
CREATE TYPE "ContentChangeKind" AS ENUM ('TITLE', 'PAGE_TEXT', 'NAMES', 'LESSONS', 'ORGANIZATION_NAME', 'PARTNER_NAME');

-- CreateEnum
CREATE TYPE "ComplaintKind" AS ENUM ('PURCHASE', 'LEARNING', 'PERSONAL_DATA', 'CONTENT', 'INTIMATE_OR_IMPERSONATION', 'LEGAL_ORDER', 'OTHER');

-- CreateEnum
CREATE TYPE "ComplaintStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'CLOSED', 'SPAM');

-- CreateEnum
CREATE TYPE "ActorKind" AS ENUM ('USER', 'ADMIN', 'SYSTEM', 'AI');

-- CreateEnum
CREATE TYPE "ConsentPurpose" AS ENUM ('TERMS_OF_USE', 'PRIVACY_NOTICE', 'SESSION_RECORDING', 'SESSION_REPLAY', 'MARKETING_EMAIL', 'MENTOR_NAME_PUBLIC', 'ORGANIZATION_ACCESS', 'CONTENT_NAME_PUBLIC');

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
    "type" "OrgType" NOT NULL DEFAULT 'STUDIO',
    "status" "OrgStatus" NOT NULL DEFAULT 'APPLIED',
    "sell_status" "OrgSideStatus" NOT NULL DEFAULT 'NONE',
    "buy_status" "OrgSideStatus" NOT NULL DEFAULT 'NONE',
    "slug" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "about" TEXT,
    "gstin" TEXT,
    "state_code" TEXT,
    "support_email" TEXT,
    "legal_name" TEXT,
    "billing_address" TEXT,
    "billing_email" TEXT,
    "commission_bps" INTEGER,
    "is_platform" BOOLEAN NOT NULL DEFAULT false,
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
    "role" "OrganizationRole" NOT NULL,
    "status" "MemberStatus" NOT NULL DEFAULT 'ACTIVE',
    "left_name" TEXT,
    "left_email" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invitations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "role" "OrganizationRole" NOT NULL DEFAULT 'ORG_STUDENT',
    "token_hash" TEXT NOT NULL,
    "status" "InvitationStatus" NOT NULL DEFAULT 'PENDING',
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "inviter_id" UUID NOT NULL,
    "accepted_by_id" UUID,
    "responded_at" TIMESTAMPTZ(3),
    "moved_to_user_id" UUID,
    "reminders_stopped_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "invitations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "categories" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "icon" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products" (
    "id" UUID NOT NULL,
    "type" "ProductType" NOT NULL,
    "organization_id" UUID,
    "created_by_id" UUID,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "summary" TEXT,
    "status" "PublishStatus" NOT NULL DEFAULT 'DRAFT',
    "visibility" "CatalogVisibility" NOT NULL DEFAULT 'MARKETPLACE',
    "category_id" UUID,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "thumbnail_asset_id" UUID,
    "published_version_id" UUID,
    "published_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "courses" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "product_type" "ProductType" NOT NULL DEFAULT 'COURSE',
    "kind" "CourseKind" NOT NULL DEFAULT 'COURSE',
    "description" TEXT,
    "outcomes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "prerequisites" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "language" TEXT NOT NULL DEFAULT 'en',
    "level" "CourseLevel" NOT NULL DEFAULT 'BEGINNER',
    "self_paced_enabled" BOOLEAN NOT NULL DEFAULT true,
    "live_enabled" BOOLEAN NOT NULL DEFAULT false,
    "estimated_minutes" INTEGER,
    "certificate_enabled" BOOLEAN NOT NULL DEFAULT true,
    "certificate_template_id" UUID,
    "refund_window_days" INTEGER NOT NULL DEFAULT 14,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "courses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "course_instructors" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "course_instructors_pkey" PRIMARY KEY ("id")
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
    "enrollment_closes_at" TIMESTAMPTZ(3),
    "capacity" INTEGER,
    "status" "CohortStatus" NOT NULL DEFAULT 'DRAFT',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cohorts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "enrollments" (
    "id" UUID NOT NULL,
    "seller_organization_id" UUID NOT NULL,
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
    "license_id" UUID,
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
    "project_run_id" UUID,
    "program_group_id" UUID,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "scheduled_start_at" TIMESTAMPTZ(3) NOT NULL,
    "scheduled_end_at" TIMESTAMPTZ(3) NOT NULL,
    "provider" "LiveProvider" NOT NULL DEFAULT 'EXTERNAL_LINK',
    "provider_session_ref" TEXT,
    "join_url" TEXT,
    "host_id" UUID NOT NULL,
    "status" "LiveSessionStatus" NOT NULL DEFAULT 'SCHEDULED',
    "started_at" TIMESTAMPTZ(3),
    "ended_at" TIMESTAMPTZ(3),
    "recording_video_asset_id" UUID,
    "is_recorded" BOOLEAN NOT NULL DEFAULT false,
    "recording_checked_at" TIMESTAMPTZ(3),
    "recording_checked_by_id" UUID,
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
CREATE TABLE "course_assignments" (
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

    CONSTRAINT "course_assignments_pkey" PRIMARY KEY ("id")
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
    "step_submission_id" UUID,
    "media_asset_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "submission_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "projects" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "product_type" "ProductType" NOT NULL DEFAULT 'PROJECT',
    "author_id" UUID,
    "tier" "ProjectTier" NOT NULL,
    "tech_stack" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "duration_weeks_min" INTEGER NOT NULL,
    "duration_weeks_max" INTEGER NOT NULL,
    "mentor_minutes_budget" INTEGER NOT NULL,
    "defense_required" BOOLEAN NOT NULL DEFAULT false,
    "partner_company_name" TEXT,
    "prerequisites" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "outcomes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "certificate_enabled" BOOLEAN NOT NULL DEFAULT true,
    "certificate_template_id" UUID,
    "refundable_until_kickoff" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_versions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "brief" TEXT NOT NULL,
    "rubric_id" UUID NOT NULL,
    "included_reviews" INTEGER NOT NULL DEFAULT 2,
    "submitted_at" TIMESTAMPTZ(3),
    "approved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "project_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_steps" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "project_version_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "deliverables" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "position" INTEGER NOT NULL,
    "expected_week" INTEGER,
    "is_review_checkpoint" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "project_steps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_runs" (
    "id" UUID NOT NULL,
    "seller_organization_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "source" "ProjectRunSource" NOT NULL,
    "order_item_id" UUID,
    "subscription_credit_id" UUID,
    "license_id" UUID,
    "program_enrollment_id" UUID,
    "status" "ProjectRunStatus" NOT NULL DEFAULT 'PENDING_KICKOFF',
    "requested_mentor_level" "MentorLevel",
    "project_version_id" UUID NOT NULL,
    "extra_reviews" INTEGER NOT NULL DEFAULT 0,
    "mentor_kickoff_at" TIMESTAMPTZ(3),
    "kickoff_outcome" "KickoffOutcome",
    "mentor_missed_kickoff_at" TIMESTAMPTZ(3),
    "student_missed_kickoff_at" TIMESTAMPTZ(3),
    "started_at" TIMESTAMPTZ(3),
    "due_at" TIMESTAMPTZ(3),
    "final_marking_due_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "final_score_bps" INTEGER,
    "repo_url" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "project_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_day_credits" (
    "id" UUID NOT NULL,
    "project_run_id" UUID NOT NULL,
    "reason" "DayCreditReason" NOT NULL,
    "days" INTEGER NOT NULL,
    "from_day" DATE,
    "to_day" DATE,
    "project_review_id" UUID,
    "refund_id" UUID,
    "given_by_id" UUID NOT NULL,
    "taken_back_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_day_credits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mentor_assignments" (
    "id" UUID NOT NULL,
    "project_run_id" UUID NOT NULL,
    "mentor_profile_id" UUID NOT NULL,
    "role" "MentorAssignmentRole" NOT NULL DEFAULT 'PRIMARY',
    "assigned_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "assigned_by_id" UUID,
    "unassigned_at" TIMESTAMPTZ(3),
    "checkpoint_fee_minor" BIGINT NOT NULL,
    "final_fee_minor" BIGINT NOT NULL,
    "defense_fee_minor" BIGINT,
    "fee_currency" TEXT NOT NULL DEFAULT 'INR',
    "kickoff_url" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "mentor_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "step_submissions" (
    "id" UUID NOT NULL,
    "project_run_id" UUID NOT NULL,
    "project_version_id" UUID NOT NULL,
    "project_step_id" UUID NOT NULL,
    "attempt_no" INTEGER NOT NULL DEFAULT 1,
    "notes" TEXT,
    "repo_url" TEXT,
    "artifact_url" TEXT,
    "status" "StepSubmissionStatus" NOT NULL DEFAULT 'SUBMITTED',
    "submitted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "step_submissions_pkey" PRIMARY KEY ("id")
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
    "project_run_id" UUID NOT NULL,
    "step_submission_id" UUID,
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
    "due_at" TIMESTAMPTZ(3),
    "started_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "project_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reviewed_submissions" (
    "project_review_id" UUID NOT NULL,
    "step_submission_id" UUID NOT NULL,
    "project_run_id" UUID NOT NULL,

    CONSTRAINT "reviewed_submissions_pkey" PRIMARY KEY ("project_review_id","step_submission_id")
);

-- CreateTable
CREATE TABLE "verdict_appeals" (
    "id" UUID NOT NULL,
    "project_review_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "AppealStatus" NOT NULL DEFAULT 'OPEN',
    "decided_at" TIMESTAMPTZ(3),
    "decided_by_id" UUID,
    "decision_note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "verdict_appeals_pkey" PRIMARY KEY ("id")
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
    "max_active_runs" INTEGER NOT NULL DEFAULT 5,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "mentor_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prices" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "product_type" "ProductType" NOT NULL,
    "cohort_id" UUID,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "region" TEXT,
    "interval" "BillingInterval",
    "mentor_level" "MentorLevel",
    "amount_minor" BIGINT NOT NULL,
    "compare_at_minor" BIGINT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "prices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "price_periods" (
    "id" UUID NOT NULL,
    "price_id" UUID NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "on_sale" BOOLEAN NOT NULL,
    "reduced" BOOLEAN NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "price_periods_pkey" PRIMARY KEY ("id")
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
    "product_id" UUID NOT NULL,
    "product_type" "ProductType" NOT NULL,
    "cohort_id" UUID,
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
    "product_id" UUID,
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
    "place_of_supply_state_code" TEXT,
    "placed_at" TIMESTAMPTZ(3),
    "paid_at" TIMESTAMPTZ(3),
    "expires_at" TIMESTAMPTZ(3),
    "request_key" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_items" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "product_type" "ProductType" NOT NULL,
    "cohort_id" UUID,
    "seller_organization_id" UUID,
    "title" TEXT NOT NULL,
    "price_id" UUID,
    "mentor_level" "MentorLevel",
    "project_version_id" UUID,
    "unit_amount_minor" BIGINT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "discount_minor" BIGINT NOT NULL DEFAULT 0,
    "tax_minor" BIGINT NOT NULL DEFAULT 0,
    "tax_rate_bps" INTEGER NOT NULL DEFAULT 0,
    "total_minor" BIGINT NOT NULL,
    "commission_bps" INTEGER,
    "platform_fee_minor" BIGINT,
    "seller_earnings_minor" BIGINT,
    "refund_window_days" INTEGER NOT NULL DEFAULT 14,
    "refund_rule_version" INTEGER NOT NULL,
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
    "license_id" UUID,
    "provider" "PaymentProviderKind" NOT NULL,
    "mode" "ProviderMode",
    "provider_order_ref" TEXT,
    "provider_payment_ref" TEXT,
    "method" "PaymentMethod",
    "amount_minor" BIGINT NOT NULL,
    "tax_deducted_minor" BIGINT NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "status" "PaymentStatus" NOT NULL DEFAULT 'CREATED',
    "failure_code" TEXT,
    "failure_message" TEXT,
    "reversed_at" TIMESTAMPTZ(3),
    "reversed_by_id" UUID,
    "reversal_reason" TEXT,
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
    "failure_closed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "refunds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "external_refunds" (
    "id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "provider_refund_ref" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL,
    "recorded_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "external_refunds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_disputes" (
    "id" UUID NOT NULL,
    "provider" "PaymentProviderKind" NOT NULL DEFAULT 'RAZORPAY',
    "mode" "ProviderMode" NOT NULL,
    "provider_dispute_ref" TEXT NOT NULL,
    "provider_payment_ref" TEXT NOT NULL,
    "payment_id" UUID,
    "status" "DisputeStatus" NOT NULL,
    "phase" TEXT,
    "reason" TEXT,
    "amount_minor" BIGINT NOT NULL,
    "amount_deducted_minor" BIGINT NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "respond_by" TIMESTAMPTZ(3),
    "last_event_at" TIMESTAMPTZ(3) NOT NULL,
    "decided_at" TIMESTAMPTZ(3),
    "settled_at" TIMESTAMPTZ(3),
    "settled_minor" BIGINT,
    "mandate_to_cancel" TEXT,
    "staff_reason" "DisputeStaffReason",
    "staff_decision" "DisputeStaffDecision",
    "staff_decided_at" TIMESTAMPTZ(3),
    "staff_decided_by_id" UUID,
    "staff_note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payment_disputes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_plans" (
    "id" UUID NOT NULL,
    "product_type" "ProductType" NOT NULL DEFAULT 'PLAN',
    "audience" "PlanAudience" NOT NULL DEFAULT 'LEARNER',
    "tagline" TEXT,
    "description" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "library_access" BOOLEAN NOT NULL DEFAULT false,
    "capstone_discount_bps" INTEGER NOT NULL DEFAULT 0,
    "ala_carte_discount_bps" INTEGER NOT NULL DEFAULT 0,
    "sprint_credits_per_month" INTEGER NOT NULL DEFAULT 0,
    "flagship_credits_per_year" INTEGER NOT NULL DEFAULT 0,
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
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'INCOMPLETE',
    "billing_state_code" TEXT,
    "billing_gstin" TEXT,
    "interval" "BillingInterval" NOT NULL DEFAULT 'MONTHLY',
    "current_period_start" TIMESTAMPTZ(3),
    "current_period_end" TIMESTAMPTZ(3),
    "cancel_at_period_end" BOOLEAN NOT NULL DEFAULT false,
    "cancelled_at" TIMESTAMPTZ(3),
    "paused_at" TIMESTAMPTZ(3),
    "ended_at" TIMESTAMPTZ(3),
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
    "license_id" UUID,
    "payment_id" UUID,
    "refund_id" UUID,
    "dispute_id" UUID,
    "is_reversal" BOOLEAN NOT NULL DEFAULT false,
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
    "purchase_order_ref" TEXT,
    "place_of_supply_state_code" TEXT,
    "sac_code" TEXT,
    "taxable_minor" BIGINT NOT NULL,
    "cgst_minor" BIGINT NOT NULL DEFAULT 0,
    "sgst_minor" BIGINT NOT NULL DEFAULT 0,
    "igst_minor" BIGINT NOT NULL DEFAULT 0,
    "total_minor" BIGINT NOT NULL,
    "voided_at" TIMESTAMPTZ(3),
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
CREATE TABLE "proformas" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "license_id" UUID NOT NULL,
    "replaces_id" UUID,
    "number" TEXT NOT NULL,
    "issued_at" TIMESTAMPTZ(3) NOT NULL,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "seller_legal_name" TEXT NOT NULL,
    "seller_address" TEXT NOT NULL,
    "seller_cin" TEXT NOT NULL,
    "seller_email" TEXT NOT NULL,
    "seller_phone" TEXT NOT NULL,
    "seller_website" TEXT NOT NULL,
    "seller_gstin" TEXT,
    "bank_account_name" TEXT NOT NULL,
    "bank_name" TEXT NOT NULL,
    "bank_account_number" TEXT NOT NULL,
    "bank_ifsc" TEXT NOT NULL,
    "buyer_name" TEXT NOT NULL,
    "buyer_address" TEXT NOT NULL,
    "buyer_gstin" TEXT,
    "purchase_order_ref" TEXT,
    "description" TEXT NOT NULL,
    "tax_rate_bps" INTEGER NOT NULL DEFAULT 0,
    "tax_minor" BIGINT NOT NULL DEFAULT 0,
    "total_minor" BIGINT NOT NULL,
    "cancelled_at" TIMESTAMPTZ(3),
    "sent_at" TIMESTAMPTZ(3),
    "reminded_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "proformas_pkey" PRIMARY KEY ("id")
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
    "dispute_id" UUID,
    "payout_id" UUID,
    "project_run_id" UUID,
    "project_review_id" UUID,
    "subscription_id" UUID,
    "pool_redemption_id" UUID,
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
    "initiated_by_id" UUID,
    "approved_by_id" UUID,
    "processed_at" TIMESTAMPTZ(3),
    "failure_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payout_items" (
    "id" UUID NOT NULL,
    "payout_id" UUID NOT NULL,
    "ledger_entry_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "released_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payout_items_pkey" PRIMARY KEY ("id")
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
    "product_id" UUID NOT NULL,
    "product_type" "ProductType" NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT true,
    "unlock_after_item_id" UUID,

    CONSTRAINT "program_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "program_groups" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "program_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "starts_at" TIMESTAMPTZ(3),
    "ends_at" TIMESTAMPTZ(3),
    "capacity" INTEGER,
    "status" "CohortStatus" NOT NULL DEFAULT 'DRAFT',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "program_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "licenses" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "kind" "LicenseKind" NOT NULL,
    "basis" "LicenseBasis" NOT NULL DEFAULT 'PAID',
    "program_id" UUID,
    "seats" INTEGER NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "contract_ref" TEXT,
    "contract_value_minor" BIGINT,
    "confirmed_value_minor" BIGINT,
    "credit_allowance_minor" BIGINT NOT NULL DEFAULT 0,
    "activated_at" TIMESTAMPTZ(3),
    "purchase_order_ref" TEXT,
    "activation_override_reason" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "scope_all" BOOLEAN NOT NULL DEFAULT false,
    "status" "LicenseStatus" NOT NULL DEFAULT 'DRAFT',
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "licenses_pkey" PRIMARY KEY ("id")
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
CREATE TABLE "pool_redemptions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "license_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "product_type" "ProductType" NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "enrollment_id" UUID,
    "project_run_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pool_redemptions_pkey" PRIMARY KEY ("id")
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
    "program_group_id" UUID NOT NULL,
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
    "program_group_id" UUID,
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
    "project_run_id" UUID,
    "program_enrollment_id" UUID,
    "template_id" UUID,
    "holder_name" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "issuer_name" TEXT NOT NULL,
    "description" TEXT,
    "grade" TEXT,
    "show_scores" BOOLEAN NOT NULL DEFAULT true,
    "co_brand_partner_name" TEXT,
    "issued_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "revoke_reason" TEXT,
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
CREATE TABLE "discussion_threads" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "scope_type" "ThreadScopeType" NOT NULL,
    "course_id" UUID,
    "cohort_id" UUID,
    "lesson_id" UUID,
    "project_id" UUID,
    "project_run_id" UUID,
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
    "body" TEXT NOT NULL,
    "status" "PostStatus" NOT NULL DEFAULT 'VISIBLE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "discussion_posts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chats" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "project_run_id" UUID,
    "cohort_id" UUID,
    "ready_at" TIMESTAMPTZ(3),
    "closed_at" TIMESTAMPTZ(3),
    "checked_at" TIMESTAMPTZ(3),
    "lease_until" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "chats_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_members" (
    "id" UUID NOT NULL,
    "chat_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "side" "ChatSide" NOT NULL,
    "left_at" TIMESTAMPTZ(3),
    "muted_at" TIMESTAMPTZ(3),
    "last_read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "chat_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_messages" (
    "id" UUID NOT NULL,
    "chat_id" UUID NOT NULL,
    "provider_ref" TEXT NOT NULL,
    "author_id" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "announcement" BOOLEAN NOT NULL DEFAULT false,
    "sent_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_reports" (
    "id" UUID NOT NULL,
    "chat_id" UUID NOT NULL,
    "reporter_id" UUID NOT NULL,
    "message_ref" TEXT,
    "reason" "ChatReportReason" NOT NULL,
    "details" TEXT,
    "closed_at" TIMESTAMPTZ(3),
    "closed_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_blocks" (
    "blocker_id" UUID NOT NULL,
    "blocked_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_blocks_pkey" PRIMARY KEY ("blocker_id","blocked_id")
);

-- CreateTable
CREATE TABLE "chat_accounts" (
    "user_id" UUID NOT NULL,
    "last_connected_at" TIMESTAMPTZ(3),
    "deleted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "chat_accounts_pkey" PRIMARY KEY ("user_id")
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
    "reserved_sec" INTEGER,
    "size_bytes" BIGINT,
    "status" "VideoStatus" NOT NULL DEFAULT 'UPLOAD_PENDING',
    "failure" "VideoFailure",
    "target_lesson_id" UUID,
    "target_live_session_id" UUID,
    "remove_requested_at" TIMESTAMPTZ(3),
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
CREATE TABLE "outbox_emails" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "invitation_id" UUID,
    "kind" TEXT NOT NULL,
    "about_id" UUID NOT NULL,
    "about_at" TIMESTAMPTZ(3) NOT NULL,
    "subject" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "useful_until" TIMESTAMPTZ(3) NOT NULL,
    "status" "OutboxEmailStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL,
    "last_attempt_at" TIMESTAMPTZ(3),
    "sent_at" TIMESTAMPTZ(3),
    "provider_ref" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "outbox_emails_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "category" "NotificationCategory" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "action_url" TEXT,
    "dedupe_key" TEXT,
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "content_decisions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "course_id" UUID,
    "project_id" UUID,
    "kind" "ContentDecisionKind" NOT NULL,
    "reason" TEXT NOT NULL,
    "decided_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "content_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "content_changes" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "course_id" UUID,
    "project_id" UUID,
    "kinds" "ContentChangeKind"[],
    "first_changed_at" TIMESTAMPTZ(3) NOT NULL,
    "last_changed_at" TIMESTAMPTZ(3) NOT NULL,
    "last_changed_by_id" UUID NOT NULL,
    "seen_at" TIMESTAMPTZ(3),
    "seen_by_id" UUID,

    CONSTRAINT "content_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "complaints" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "kind" "ComplaintKind" NOT NULL,
    "status" "ComplaintStatus" NOT NULL DEFAULT 'OPEN',
    "user_id" UUID,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "reference" TEXT,
    "text" TEXT NOT NULL,
    "acknowledge_by" TIMESTAMPTZ(3) NOT NULL,
    "resolve_by" TIMESTAMPTZ(3) NOT NULL,
    "acknowledged_at" TIMESTAMPTZ(3),
    "answer" TEXT,
    "closed_at" TIMESTAMPTZ(3),
    "closed_by_id" UUID,
    "copy_sent_at" TIMESTAMPTZ(3),
    "answer_sent_at" TIMESTAMPTZ(3),
    "copy_claimed_at" TIMESTAMPTZ(3),
    "urgent_claimed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "complaints_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "actor_id" UUID,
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
    "organization_id" UUID,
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
    "grievance_officer_name" TEXT,
    "grievance_officer_title" TEXT,
    "grievance_email" TEXT,
    "grievance_phone" TEXT,
    "support_landline" TEXT,
    "grievance_landline" TEXT,
    "dark_pattern_checked_at" TIMESTAMPTZ(3),
    "bank_account_name" TEXT,
    "bank_name" TEXT,
    "bank_account_number" TEXT,
    "bank_ifsc" TEXT,
    "bank_changed_at" TIMESTAMPTZ(3),
    "trial_max_students" INTEGER NOT NULL DEFAULT 30,
    "trial_max_days" INTEGER NOT NULL DEFAULT 60,
    "gst_turnover_limit_minor" BIGINT NOT NULL DEFAULT 200000000,
    "video_studio_minutes" INTEGER NOT NULL DEFAULT 3000,
    "video_monthly_minutes" INTEGER NOT NULL DEFAULT 20000,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "platform_settings_pkey" PRIMARY KEY ("id")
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
CREATE UNIQUE INDEX "organizations_one_platform_key" ON "organizations"("is_platform") WHERE (is_platform);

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
CREATE INDEX "invitations_moved_to_user_id_idx" ON "invitations"("moved_to_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "invitations_pending_per_org_email_key" ON "invitations"("organization_id", "email") WHERE (status = 'PENDING');

-- CreateIndex
CREATE UNIQUE INDEX "categories_slug_key" ON "categories"("slug");

-- CreateIndex
CREATE INDEX "products_type_status_visibility_idx" ON "products"("type", "status", "visibility");

-- CreateIndex
CREATE INDEX "products_category_id_idx" ON "products"("category_id");

-- CreateIndex
CREATE INDEX "products_organization_id_thumbnail_asset_id_idx" ON "products"("organization_id", "thumbnail_asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "products_organization_id_type_slug_key" ON "products"("organization_id", "type", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "products_organization_id_id_type_key" ON "products"("organization_id", "id", "type");

-- CreateIndex
CREATE UNIQUE INDEX "products_id_type_key" ON "products"("id", "type");

-- CreateIndex
CREATE UNIQUE INDEX "courses_organization_id_id_product_type_key" ON "courses"("organization_id", "id", "product_type");

-- CreateIndex
CREATE UNIQUE INDEX "courses_organization_id_id_key" ON "courses"("organization_id", "id");

-- CreateIndex
CREATE INDEX "course_instructors_organization_id_user_id_idx" ON "course_instructors"("organization_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "course_instructors_course_id_user_id_key" ON "course_instructors"("course_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "course_instructors_course_id_position_key" ON "course_instructors"("course_id", "position");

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
CREATE INDEX "cohorts_organization_id_starts_at_idx" ON "cohorts"("organization_id", "starts_at");

-- CreateIndex
CREATE UNIQUE INDEX "cohorts_course_id_slug_key" ON "cohorts"("course_id", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "cohorts_course_id_id_key" ON "cohorts"("course_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "cohorts_organization_id_id_key" ON "cohorts"("organization_id", "id");

-- CreateIndex
CREATE INDEX "enrollments_course_id_idx" ON "enrollments"("course_id");

-- CreateIndex
CREATE INDEX "enrollments_cohort_id_idx" ON "enrollments"("cohort_id");

-- CreateIndex
CREATE INDEX "enrollments_seller_organization_id_course_id_idx" ON "enrollments"("seller_organization_id", "course_id");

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
CREATE INDEX "enrollment_grants_license_id_idx" ON "enrollment_grants"("license_id");

-- CreateIndex
CREATE INDEX "enrollment_grants_program_enrollment_id_idx" ON "enrollment_grants"("program_enrollment_id");

-- CreateIndex
CREATE INDEX "enrollment_grants_granted_by_id_idx" ON "enrollment_grants"("granted_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "enrollment_grants_open_order_item_key" ON "enrollment_grants"("order_item_id") WHERE (order_item_id IS NOT NULL AND revoked_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "enrollment_grants_open_subscription_key" ON "enrollment_grants"("enrollment_id", "subscription_id") WHERE (subscription_id IS NOT NULL AND revoked_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "enrollment_grants_open_license_key" ON "enrollment_grants"("enrollment_id", "license_id") WHERE (source = 'ORG_LICENSE' AND revoked_at IS NULL);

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
CREATE INDEX "live_sessions_course_id_idx" ON "live_sessions"("course_id");

-- CreateIndex
CREATE INDEX "live_sessions_program_group_id_idx" ON "live_sessions"("program_group_id");

-- CreateIndex
CREATE INDEX "live_sessions_host_id_idx" ON "live_sessions"("host_id");

-- CreateIndex
CREATE UNIQUE INDEX "live_sessions_project_run_id_id_key" ON "live_sessions"("project_run_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "live_sessions_organization_id_id_key" ON "live_sessions"("organization_id", "id");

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
CREATE INDEX "quiz_attempts_due_at_idx" ON "quiz_attempts"("due_at") WHERE (submitted_at IS NULL);

-- CreateIndex
CREATE INDEX "quiz_attempts_enrollment_id_idx" ON "quiz_attempts"("enrollment_id");

-- CreateIndex
CREATE UNIQUE INDEX "quiz_attempts_quiz_id_user_id_attempt_no_key" ON "quiz_attempts"("quiz_id", "user_id", "attempt_no");

-- CreateIndex
CREATE UNIQUE INDEX "quiz_answers_attempt_id_question_id_key" ON "quiz_answers"("attempt_id", "question_id");

-- CreateIndex
CREATE UNIQUE INDEX "course_assignments_lesson_id_key" ON "course_assignments"("lesson_id");

-- CreateIndex
CREATE UNIQUE INDEX "course_assignments_organization_id_lesson_id_key" ON "course_assignments"("organization_id", "lesson_id");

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
CREATE INDEX "submission_files_step_submission_id_idx" ON "submission_files"("step_submission_id");

-- CreateIndex
CREATE INDEX "submission_files_media_asset_id_idx" ON "submission_files"("media_asset_id");

-- CreateIndex
CREATE INDEX "projects_organization_id_author_id_idx" ON "projects"("organization_id", "author_id");

-- CreateIndex
CREATE UNIQUE INDEX "projects_organization_id_id_product_type_key" ON "projects"("organization_id", "id", "product_type");

-- CreateIndex
CREATE UNIQUE INDEX "projects_organization_id_id_key" ON "projects"("organization_id", "id");

-- CreateIndex
CREATE INDEX "project_versions_rubric_id_idx" ON "project_versions"("rubric_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_versions_organization_id_id_key" ON "project_versions"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "project_versions_project_id_id_key" ON "project_versions"("project_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "project_versions_project_id_number_key" ON "project_versions"("project_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "project_versions_one_open_key" ON "project_versions"("project_id") WHERE (approved_at IS NULL);

-- CreateIndex
CREATE INDEX "project_steps_project_version_id_position_idx" ON "project_steps"("project_version_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "project_steps_project_version_id_id_key" ON "project_steps"("project_version_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "project_runs_order_item_id_key" ON "project_runs"("order_item_id");

-- CreateIndex
CREATE INDEX "project_runs_project_id_status_idx" ON "project_runs"("project_id", "status");

-- CreateIndex
CREATE INDEX "project_runs_user_id_status_idx" ON "project_runs"("user_id", "status");

-- CreateIndex
CREATE INDEX "project_runs_status_due_at_idx" ON "project_runs"("status", "due_at");

-- CreateIndex
CREATE INDEX "project_runs_final_marking_due_at_idx" ON "project_runs"("final_marking_due_at") WHERE (final_marking_due_at IS NOT NULL);

-- CreateIndex
CREATE INDEX "project_runs_license_id_idx" ON "project_runs"("license_id");

-- CreateIndex
CREATE INDEX "project_runs_subscription_credit_id_idx" ON "project_runs"("subscription_credit_id");

-- CreateIndex
CREATE INDEX "project_runs_program_enrollment_id_idx" ON "project_runs"("program_enrollment_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_runs_one_per_program_project_key" ON "project_runs"("program_enrollment_id", "project_id") WHERE (program_enrollment_id IS NOT NULL AND status <> 'WITHDRAWN');

-- CreateIndex
CREATE UNIQUE INDEX "project_runs_seller_organization_id_id_key" ON "project_runs"("seller_organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "project_runs_project_version_id_id_key" ON "project_runs"("project_version_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "project_runs_user_id_id_key" ON "project_runs"("user_id", "id");

-- CreateIndex
CREATE INDEX "project_day_credits_project_run_id_idx" ON "project_day_credits"("project_run_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_day_credits_one_extension_key" ON "project_day_credits"("project_run_id") WHERE (reason = 'STUDENT_EXTENSION');

-- CreateIndex
CREATE UNIQUE INDEX "project_day_credits_wait_once_key" ON "project_day_credits"("project_run_id", "reason", "from_day") WHERE (taken_back_at IS NULL AND from_day IS NOT NULL);

-- CreateIndex
CREATE UNIQUE INDEX "project_day_credits_time_to_fix_once_key" ON "project_day_credits"("project_review_id") WHERE (reason = 'TIME_TO_FIX');

-- CreateIndex
CREATE INDEX "mentor_assignments_mentor_profile_id_unassigned_at_idx" ON "mentor_assignments"("mentor_profile_id", "unassigned_at");

-- CreateIndex
CREATE UNIQUE INDEX "mentor_assignments_project_run_id_id_key" ON "mentor_assignments"("project_run_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "mentor_assignments_one_active_primary_key" ON "mentor_assignments"("project_run_id") WHERE (role = 'PRIMARY' AND unassigned_at IS NULL);

-- CreateIndex
CREATE INDEX "step_submissions_status_idx" ON "step_submissions"("status");

-- CreateIndex
CREATE INDEX "step_submissions_project_step_id_idx" ON "step_submissions"("project_step_id");

-- CreateIndex
CREATE UNIQUE INDEX "step_submissions_project_run_id_project_step_id_attempt_no_key" ON "step_submissions"("project_run_id", "project_step_id", "attempt_no");

-- CreateIndex
CREATE UNIQUE INDEX "step_submissions_project_run_id_id_key" ON "step_submissions"("project_run_id", "id");

-- CreateIndex
CREATE INDEX "rubric_criteria_rubric_id_position_idx" ON "rubric_criteria"("rubric_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "rubric_levels_criterion_id_position_key" ON "rubric_levels"("criterion_id", "position");

-- CreateIndex
CREATE INDEX "project_reviews_status_due_at_idx" ON "project_reviews"("status", "due_at");

-- CreateIndex
CREATE INDEX "project_reviews_reviewer_id_idx" ON "project_reviews"("reviewer_id");

-- CreateIndex
CREATE INDEX "project_reviews_step_submission_id_idx" ON "project_reviews"("step_submission_id");

-- CreateIndex
CREATE INDEX "project_reviews_mentor_assignment_id_idx" ON "project_reviews"("mentor_assignment_id");

-- CreateIndex
CREATE INDEX "project_reviews_live_session_id_idx" ON "project_reviews"("live_session_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_reviews_project_run_id_id_key" ON "project_reviews"("project_run_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "project_reviews_one_original_verdict_key" ON "project_reviews"("project_run_id", "kind") WHERE ((kind = 'MENTOR_FINAL' OR kind = 'DEFENSE') AND status = 'COMPLETED' AND supersedes_review_id IS NULL AND second_mark_of_id IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "project_reviews_project_run_id_kind_id_key" ON "project_reviews"("project_run_id", "kind", "id");

-- CreateIndex
CREATE UNIQUE INDEX "project_reviews_superseded_once_key" ON "project_reviews"("project_run_id", "kind", "supersedes_review_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_reviews_second_marked_once_key" ON "project_reviews"("project_run_id", "kind", "second_mark_of_id");

-- CreateIndex
CREATE INDEX "reviewed_submissions_step_submission_id_idx" ON "reviewed_submissions"("step_submission_id");

-- CreateIndex
CREATE UNIQUE INDEX "verdict_appeals_project_review_id_key" ON "verdict_appeals"("project_review_id");

-- CreateIndex
CREATE INDEX "verdict_appeals_status_created_at_idx" ON "verdict_appeals"("status", "created_at");

-- CreateIndex
CREATE INDEX "verdict_appeals_decided_by_id_idx" ON "verdict_appeals"("decided_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "rubric_scores_project_review_id_rubric_criterion_id_key" ON "rubric_scores"("project_review_id", "rubric_criterion_id");

-- CreateIndex
CREATE UNIQUE INDEX "mentor_profiles_user_id_key" ON "mentor_profiles"("user_id");

-- CreateIndex
CREATE INDEX "mentor_profiles_status_level_idx" ON "mentor_profiles"("status", "level");

-- CreateIndex
CREATE INDEX "prices_cohort_id_idx" ON "prices"("cohort_id");

-- CreateIndex
CREATE UNIQUE INDEX "prices_one_active_key" ON "prices"("product_id", "cohort_id", "currency", "region", "interval", "mentor_level") WHERE (active);

-- CreateIndex
CREATE UNIQUE INDEX "prices_product_id_id_key" ON "prices"("product_id", "id");

-- CreateIndex
CREATE INDEX "price_periods_price_id_started_at_idx" ON "price_periods"("price_id", "started_at");

-- CreateIndex
CREATE INDEX "carts_user_id_status_idx" ON "carts"("user_id", "status");

-- CreateIndex
CREATE INDEX "carts_anonymous_id_status_idx" ON "carts"("anonymous_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "carts_one_active_per_user_key" ON "carts"("user_id") WHERE (status = 'ACTIVE' AND user_id IS NOT NULL);

-- CreateIndex
CREATE INDEX "cart_items_cart_id_idx" ON "cart_items"("cart_id");

-- CreateIndex
CREATE INDEX "cart_items_cohort_id_idx" ON "cart_items"("cohort_id");

-- CreateIndex
CREATE INDEX "cart_items_product_id_idx" ON "cart_items"("product_id");

-- CreateIndex
CREATE INDEX "coupons_organization_id_active_idx" ON "coupons"("organization_id", "active");

-- CreateIndex
CREATE INDEX "coupons_campaign_idx" ON "coupons"("campaign");

-- CreateIndex
CREATE INDEX "coupon_scope_items_coupon_id_idx" ON "coupon_scope_items"("coupon_id");

-- CreateIndex
CREATE INDEX "coupon_scope_items_product_id_idx" ON "coupon_scope_items"("product_id");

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
CREATE UNIQUE INDEX "orders_user_id_request_key_key" ON "orders"("user_id", "request_key");

-- CreateIndex
CREATE INDEX "order_items_order_id_idx" ON "order_items"("order_id");

-- CreateIndex
CREATE INDEX "order_items_seller_organization_id_created_at_idx" ON "order_items"("seller_organization_id", "created_at");

-- CreateIndex
CREATE INDEX "order_items_cohort_id_idx" ON "order_items"("cohort_id");

-- CreateIndex
CREATE INDEX "order_items_product_id_idx" ON "order_items"("product_id");

-- CreateIndex
CREATE INDEX "order_items_fulfillment_status_idx" ON "order_items"("fulfillment_status");

-- CreateIndex
CREATE INDEX "payments_order_id_idx" ON "payments"("order_id");

-- CreateIndex
CREATE INDEX "payments_subscription_id_idx" ON "payments"("subscription_id");

-- CreateIndex
CREATE INDEX "payments_license_id_idx" ON "payments"("license_id");

-- CreateIndex
CREATE INDEX "payments_status_created_at_idx" ON "payments"("status", "created_at");

-- CreateIndex
CREATE INDEX "payments_captured_at_idx" ON "payments"("captured_at");

-- CreateIndex
CREATE INDEX "payments_reversed_by_id_idx" ON "payments"("reversed_by_id");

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
CREATE UNIQUE INDEX "external_refunds_provider_refund_ref_key" ON "external_refunds"("provider_refund_ref");

-- CreateIndex
CREATE INDEX "external_refunds_payment_id_idx" ON "external_refunds"("payment_id");

-- CreateIndex
CREATE INDEX "external_refunds_recorded_by_id_idx" ON "external_refunds"("recorded_by_id");

-- CreateIndex
CREATE INDEX "payment_disputes_payment_id_idx" ON "payment_disputes"("payment_id");

-- CreateIndex
CREATE INDEX "payment_disputes_status_respond_by_idx" ON "payment_disputes"("status", "respond_by");

-- CreateIndex
CREATE INDEX "payment_disputes_staff_decided_by_id_idx" ON "payment_disputes"("staff_decided_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_disputes_provider_provider_dispute_ref_key" ON "payment_disputes"("provider", "provider_dispute_ref");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_plans_id_product_type_key" ON "subscription_plans"("id", "product_type");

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
CREATE UNIQUE INDEX "invoices_refund_id_key" ON "invoices"("refund_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_dispute_id_key" ON "invoices"("dispute_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_number_key" ON "invoices"("number");

-- CreateIndex
CREATE INDEX "invoices_payment_id_idx" ON "invoices"("payment_id");

-- CreateIndex
CREATE INDEX "invoices_order_id_idx" ON "invoices"("order_id");

-- CreateIndex
CREATE INDEX "invoices_subscription_id_idx" ON "invoices"("subscription_id");

-- CreateIndex
CREATE INDEX "invoices_license_id_idx" ON "invoices"("license_id");

-- CreateIndex
CREATE INDEX "invoices_corrects_invoice_id_idx" ON "invoices"("corrects_invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_one_per_payment_key" ON "invoices"("payment_id") WHERE (payment_id IS NOT NULL AND (kind = 'INVOICE' OR kind = 'TAX_INVOICE'));

-- CreateIndex
CREATE UNIQUE INDEX "invoices_one_per_order_key" ON "invoices"("order_id") WHERE (order_id IS NOT NULL AND (kind = 'INVOICE' OR kind = 'TAX_INVOICE'));

-- CreateIndex
CREATE UNIQUE INDEX "invoices_credit_per_reversal_key" ON "invoices"("payment_id") WHERE (is_reversal);

-- CreateIndex
CREATE UNIQUE INDEX "invoice_lines_invoice_id_position_key" ON "invoice_lines"("invoice_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_series_series_financial_year_key" ON "invoice_series"("series", "financial_year");

-- CreateIndex
CREATE UNIQUE INDEX "proformas_replaces_id_key" ON "proformas"("replaces_id");

-- CreateIndex
CREATE UNIQUE INDEX "proformas_number_key" ON "proformas"("number");

-- CreateIndex
CREATE INDEX "proformas_organization_id_license_id_idx" ON "proformas"("organization_id", "license_id");

-- CreateIndex
CREATE UNIQUE INDEX "proformas_one_open_per_license_key" ON "proformas"("license_id") WHERE (cancelled_at IS NULL);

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
CREATE UNIQUE INDEX "ledger_transactions_pool_redemption_id_key" ON "ledger_transactions"("pool_redemption_id");

-- CreateIndex
CREATE INDEX "ledger_transactions_kind_posted_at_idx" ON "ledger_transactions"("kind", "posted_at");

-- CreateIndex
CREATE INDEX "ledger_transactions_order_item_id_idx" ON "ledger_transactions"("order_item_id");

-- CreateIndex
CREATE INDEX "ledger_transactions_refund_id_idx" ON "ledger_transactions"("refund_id");

-- CreateIndex
CREATE INDEX "ledger_transactions_dispute_id_idx" ON "ledger_transactions"("dispute_id");

-- CreateIndex
CREATE INDEX "ledger_transactions_payout_id_idx" ON "ledger_transactions"("payout_id");

-- CreateIndex
CREATE INDEX "ledger_transactions_payment_id_idx" ON "ledger_transactions"("payment_id");

-- CreateIndex
CREATE INDEX "ledger_transactions_subscription_id_idx" ON "ledger_transactions"("subscription_id");

-- CreateIndex
CREATE INDEX "ledger_transactions_project_run_id_idx" ON "ledger_transactions"("project_run_id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_transactions_one_mentor_fee_per_review_key" ON "ledger_transactions"("project_review_id") WHERE (kind = 'MENTOR_FEE');

-- CreateIndex
CREATE INDEX "ledger_entries_account_id_created_at_idx" ON "ledger_entries"("account_id", "created_at");

-- CreateIndex
CREATE INDEX "ledger_entries_transaction_id_idx" ON "ledger_entries"("transaction_id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_entries_id_account_id_key" ON "ledger_entries"("id", "account_id");

-- CreateIndex
CREATE INDEX "payouts_account_id_status_idx" ON "payouts"("account_id", "status");

-- CreateIndex
CREATE INDEX "payouts_status_created_at_idx" ON "payouts"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "payouts_id_account_id_key" ON "payouts"("id", "account_id");

-- CreateIndex
CREATE UNIQUE INDEX "payouts_account_id_provider_ref_key" ON "payouts"("account_id", "provider_ref");

-- CreateIndex
CREATE INDEX "payout_items_payout_id_idx" ON "payout_items"("payout_id");

-- CreateIndex
CREATE UNIQUE INDEX "payout_items_one_live_per_entry_key" ON "payout_items"("ledger_entry_id") WHERE (released_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "programs_organization_id_slug_key" ON "programs"("organization_id", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "programs_organization_id_id_key" ON "programs"("organization_id", "id");

-- CreateIndex
CREATE INDEX "program_items_program_id_position_idx" ON "program_items"("program_id", "position");

-- CreateIndex
CREATE INDEX "program_items_product_id_idx" ON "program_items"("product_id");

-- CreateIndex
CREATE INDEX "program_groups_program_id_status_idx" ON "program_groups"("program_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "program_groups_organization_id_id_key" ON "program_groups"("organization_id", "id");

-- CreateIndex
CREATE INDEX "licenses_organization_id_status_idx" ON "licenses"("organization_id", "status");

-- CreateIndex
CREATE INDEX "licenses_status_ends_at_idx" ON "licenses"("status", "ends_at");

-- CreateIndex
CREATE INDEX "licenses_organization_id_program_id_idx" ON "licenses"("organization_id", "program_id");

-- CreateIndex
CREATE UNIQUE INDEX "licenses_organization_id_id_key" ON "licenses"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "licenses_one_running_trial_key" ON "licenses"("organization_id") WHERE (basis = 'TRIAL' AND status = 'ACTIVE');

-- CreateIndex
CREATE UNIQUE INDEX "license_scope_items_license_id_course_id_key" ON "license_scope_items"("license_id", "course_id");

-- CreateIndex
CREATE INDEX "pool_redemptions_product_id_idx" ON "pool_redemptions"("product_id");

-- CreateIndex
CREATE INDEX "pool_redemptions_license_id_created_at_idx" ON "pool_redemptions"("license_id", "created_at");

-- CreateIndex
CREATE INDEX "pool_redemptions_user_id_idx" ON "pool_redemptions"("user_id");

-- CreateIndex
CREATE INDEX "pool_redemptions_enrollment_id_idx" ON "pool_redemptions"("enrollment_id");

-- CreateIndex
CREATE INDEX "pool_redemptions_project_run_id_idx" ON "pool_redemptions"("project_run_id");

-- CreateIndex
CREATE UNIQUE INDEX "pool_redemptions_license_id_user_id_product_id_key" ON "pool_redemptions"("license_id", "user_id", "product_id");

-- CreateIndex
CREATE INDEX "license_seats_license_id_status_idx" ON "license_seats"("license_id", "status");

-- CreateIndex
CREATE INDEX "license_seats_user_id_idx" ON "license_seats"("user_id");

-- CreateIndex
CREATE INDEX "license_seats_invite_email_idx" ON "license_seats"("invite_email");

-- CreateIndex
CREATE UNIQUE INDEX "license_seats_license_id_user_id_key" ON "license_seats"("license_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "license_seats_invited_email_key" ON "license_seats"("license_id", "invite_email") WHERE (user_id IS NULL AND invite_email IS NOT NULL);

-- CreateIndex
CREATE INDEX "program_enrollments_organization_id_idx" ON "program_enrollments"("organization_id");

-- CreateIndex
CREATE INDEX "program_enrollments_license_seat_id_idx" ON "program_enrollments"("license_seat_id");

-- CreateIndex
CREATE UNIQUE INDEX "program_enrollments_program_group_id_user_id_key" ON "program_enrollments"("program_group_id", "user_id");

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
CREATE INDEX "credentials_project_run_id_idx" ON "credentials"("project_run_id");

-- CreateIndex
CREATE INDEX "credentials_program_enrollment_id_idx" ON "credentials"("program_enrollment_id");

-- CreateIndex
CREATE UNIQUE INDEX "credentials_one_per_course_key" ON "credentials"("user_id", "course_id") WHERE (kind = 'COURSE' AND revoked_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "credentials_one_per_project_run_key" ON "credentials"("project_run_id") WHERE (kind = 'PROJECT' AND revoked_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "credentials_one_per_program_enrollment_key" ON "credentials"("program_enrollment_id") WHERE (kind = 'PROGRAM' AND revoked_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "portfolio_profiles_user_id_key" ON "portfolio_profiles"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "portfolio_profiles_slug_key" ON "portfolio_profiles"("slug");

-- CreateIndex
CREATE INDEX "discussion_threads_course_id_last_activity_at_idx" ON "discussion_threads"("course_id", "last_activity_at");

-- CreateIndex
CREATE INDEX "discussion_threads_cohort_id_last_activity_at_idx" ON "discussion_threads"("cohort_id", "last_activity_at");

-- CreateIndex
CREATE INDEX "discussion_threads_lesson_id_idx" ON "discussion_threads"("lesson_id");

-- CreateIndex
CREATE INDEX "discussion_threads_project_id_idx" ON "discussion_threads"("project_id");

-- CreateIndex
CREATE INDEX "discussion_threads_project_run_id_idx" ON "discussion_threads"("project_run_id");

-- CreateIndex
CREATE INDEX "discussion_threads_organization_id_last_activity_at_idx" ON "discussion_threads"("organization_id", "last_activity_at");

-- CreateIndex
CREATE INDEX "discussion_threads_author_id_idx" ON "discussion_threads"("author_id");

-- CreateIndex
CREATE UNIQUE INDEX "discussion_threads_id_accepted_post_id_key" ON "discussion_threads"("id", "accepted_post_id");

-- CreateIndex
CREATE INDEX "discussion_posts_thread_id_created_at_idx" ON "discussion_posts"("thread_id", "created_at");

-- CreateIndex
CREATE INDEX "discussion_posts_author_id_idx" ON "discussion_posts"("author_id");

-- CreateIndex
CREATE UNIQUE INDEX "discussion_posts_thread_id_id_key" ON "discussion_posts"("thread_id", "id");

-- CreateIndex
CREATE INDEX "chats_closed_at_idx" ON "chats"("closed_at");

-- CreateIndex
CREATE UNIQUE INDEX "chats_organization_id_project_run_id_key" ON "chats"("organization_id", "project_run_id");

-- CreateIndex
CREATE UNIQUE INDEX "chats_organization_id_cohort_id_key" ON "chats"("organization_id", "cohort_id");

-- CreateIndex
CREATE INDEX "chat_members_user_id_idx" ON "chat_members"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "chat_members_chat_id_user_id_key" ON "chat_members"("chat_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "chat_messages_provider_ref_key" ON "chat_messages"("provider_ref");

-- CreateIndex
CREATE INDEX "chat_messages_chat_id_sent_at_idx" ON "chat_messages"("chat_id", "sent_at");

-- CreateIndex
CREATE INDEX "chat_messages_author_id_idx" ON "chat_messages"("author_id");

-- CreateIndex
CREATE INDEX "chat_reports_chat_id_idx" ON "chat_reports"("chat_id");

-- CreateIndex
CREATE INDEX "chat_reports_closed_at_created_at_idx" ON "chat_reports"("closed_at", "created_at");

-- CreateIndex
CREATE INDEX "chat_reports_reporter_id_idx" ON "chat_reports"("reporter_id");

-- CreateIndex
CREATE INDEX "chat_reports_closed_by_id_idx" ON "chat_reports"("closed_by_id");

-- CreateIndex
CREATE INDEX "chat_blocks_blocked_id_idx" ON "chat_blocks"("blocked_id");

-- CreateIndex
CREATE INDEX "chat_accounts_last_connected_at_idx" ON "chat_accounts"("last_connected_at");

-- CreateIndex
CREATE INDEX "media_assets_organization_id_kind_idx" ON "media_assets"("organization_id", "kind");

-- CreateIndex
CREATE INDEX "media_assets_uploaded_by_id_idx" ON "media_assets"("uploaded_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "media_assets_organization_id_id_key" ON "media_assets"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "video_assets_target_lesson_id_key" ON "video_assets"("target_lesson_id");

-- CreateIndex
CREATE UNIQUE INDEX "video_assets_target_live_session_id_key" ON "video_assets"("target_live_session_id");

-- CreateIndex
CREATE INDEX "video_assets_organization_id_status_idx" ON "video_assets"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "video_assets_provider_provider_video_ref_key" ON "video_assets"("provider", "provider_video_ref");

-- CreateIndex
CREATE UNIQUE INDEX "video_assets_organization_id_id_key" ON "video_assets"("organization_id", "id");

-- CreateIndex
CREATE INDEX "webhook_events_provider_status_received_at_idx" ON "webhook_events"("provider", "status", "received_at");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_events_provider_event_ref_key" ON "webhook_events"("provider", "event_ref");

-- CreateIndex
CREATE INDEX "outbox_emails_status_next_attempt_at_idx" ON "outbox_emails"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "outbox_emails_last_attempt_at_idx" ON "outbox_emails"("last_attempt_at");

-- CreateIndex
CREATE INDEX "outbox_emails_user_id_idx" ON "outbox_emails"("user_id");

-- CreateIndex
CREATE INDEX "outbox_emails_invitation_id_idx" ON "outbox_emails"("invitation_id");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_emails_kind_about_id_about_at_user_id_key" ON "outbox_emails"("kind", "about_id", "about_at", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_emails_kind_about_at_invitation_id_key" ON "outbox_emails"("kind", "about_at", "invitation_id");

-- CreateIndex
CREATE INDEX "notifications_user_id_created_at_idx" ON "notifications"("user_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "notifications_user_id_dedupe_key_key" ON "notifications"("user_id", "dedupe_key");

-- CreateIndex
CREATE INDEX "content_decisions_course_id_created_at_idx" ON "content_decisions"("course_id", "created_at");

-- CreateIndex
CREATE INDEX "content_decisions_project_id_created_at_idx" ON "content_decisions"("project_id", "created_at");

-- CreateIndex
CREATE INDEX "content_decisions_organization_id_idx" ON "content_decisions"("organization_id");

-- CreateIndex
CREATE INDEX "content_decisions_decided_by_id_idx" ON "content_decisions"("decided_by_id");

-- CreateIndex
CREATE INDEX "content_changes_organization_id_idx" ON "content_changes"("organization_id");

-- CreateIndex
CREATE INDEX "content_changes_course_id_idx" ON "content_changes"("course_id");

-- CreateIndex
CREATE INDEX "content_changes_project_id_idx" ON "content_changes"("project_id");

-- CreateIndex
CREATE INDEX "content_changes_last_changed_by_id_idx" ON "content_changes"("last_changed_by_id");

-- CreateIndex
CREATE INDEX "content_changes_seen_by_id_idx" ON "content_changes"("seen_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "content_changes_one_open_per_course_key" ON "content_changes"("course_id") WHERE (seen_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "content_changes_one_open_per_project_key" ON "content_changes"("project_id") WHERE (seen_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "content_changes_one_open_per_organization_key" ON "content_changes"("organization_id") WHERE (course_id IS NULL AND project_id IS NULL AND seen_at IS NULL);

-- CreateIndex
CREATE UNIQUE INDEX "complaints_number_key" ON "complaints"("number");

-- CreateIndex
CREATE INDEX "complaints_status_resolve_by_idx" ON "complaints"("status", "resolve_by");

-- CreateIndex
CREATE INDEX "complaints_email_created_at_idx" ON "complaints"("email", "created_at");

-- CreateIndex
CREATE INDEX "complaints_copy_claimed_at_idx" ON "complaints"("copy_claimed_at");

-- CreateIndex
CREATE INDEX "complaints_urgent_claimed_at_idx" ON "complaints"("urgent_claimed_at");

-- CreateIndex
CREATE INDEX "complaints_user_id_idx" ON "complaints"("user_id");

-- CreateIndex
CREATE INDEX "complaints_closed_by_id_idx" ON "complaints"("closed_by_id");

-- CreateIndex
CREATE INDEX "audit_logs_entity_type_entity_id_idx" ON "audit_logs"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "audit_logs_organization_id_created_at_idx" ON "audit_logs"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_actor_id_created_at_idx" ON "audit_logs"("actor_id", "created_at");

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
CREATE INDEX "consent_records_organization_id_idx" ON "consent_records"("organization_id");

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
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_moved_to_user_id_fkey" FOREIGN KEY ("moved_to_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_organization_id_thumbnail_asset_id_fkey" FOREIGN KEY ("organization_id", "thumbnail_asset_id") REFERENCES "media_assets"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_id_published_version_id_fkey" FOREIGN KEY ("id", "published_version_id") REFERENCES "project_versions"("project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "courses" ADD CONSTRAINT "courses_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "courses" ADD CONSTRAINT "courses_organization_id_id_product_type_fkey" FOREIGN KEY ("organization_id", "id", "product_type") REFERENCES "products"("organization_id", "id", "type") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "courses" ADD CONSTRAINT "courses_certificate_template_id_fkey" FOREIGN KEY ("certificate_template_id") REFERENCES "certificate_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_instructors" ADD CONSTRAINT "course_instructors_organization_id_course_id_fkey" FOREIGN KEY ("organization_id", "course_id") REFERENCES "courses"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_instructors" ADD CONSTRAINT "course_instructors_organization_id_user_id_fkey" FOREIGN KEY ("organization_id", "user_id") REFERENCES "memberships"("organization_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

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
ALTER TABLE "lesson_resources" ADD CONSTRAINT "lesson_resources_organization_id_media_asset_id_fkey" FOREIGN KEY ("organization_id", "media_asset_id") REFERENCES "media_assets"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cohorts" ADD CONSTRAINT "cohorts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cohorts" ADD CONSTRAINT "cohorts_organization_id_course_id_fkey" FOREIGN KEY ("organization_id", "course_id") REFERENCES "courses"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_seller_organization_id_fkey" FOREIGN KEY ("seller_organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_seller_organization_id_course_id_fkey" FOREIGN KEY ("seller_organization_id", "course_id") REFERENCES "courses"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_course_id_cohort_id_fkey" FOREIGN KEY ("course_id", "cohort_id") REFERENCES "cohorts"("course_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollment_grants" ADD CONSTRAINT "enrollment_grants_enrollment_id_fkey" FOREIGN KEY ("enrollment_id") REFERENCES "enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollment_grants" ADD CONSTRAINT "enrollment_grants_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollment_grants" ADD CONSTRAINT "enrollment_grants_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollment_grants" ADD CONSTRAINT "enrollment_grants_license_id_fkey" FOREIGN KEY ("license_id") REFERENCES "licenses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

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
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_organization_id_project_run_id_fkey" FOREIGN KEY ("organization_id", "project_run_id") REFERENCES "project_runs"("seller_organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_organization_id_program_group_id_fkey" FOREIGN KEY ("organization_id", "program_group_id") REFERENCES "program_groups"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_host_id_fkey" FOREIGN KEY ("host_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_organization_id_recording_video_asset_id_fkey" FOREIGN KEY ("organization_id", "recording_video_asset_id") REFERENCES "video_assets"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_recording_checked_by_id_fkey" FOREIGN KEY ("recording_checked_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_organization_id_recording_lesson_id_fkey" FOREIGN KEY ("organization_id", "recording_lesson_id") REFERENCES "lessons"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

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
ALTER TABLE "course_assignments" ADD CONSTRAINT "course_assignments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_assignments" ADD CONSTRAINT "course_assignments_organization_id_lesson_id_fkey" FOREIGN KEY ("organization_id", "lesson_id") REFERENCES "lessons"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_assignments" ADD CONSTRAINT "course_assignments_rubric_id_fkey" FOREIGN KEY ("rubric_id") REFERENCES "rubrics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assignment_submissions" ADD CONSTRAINT "assignment_submissions_assignment_id_fkey" FOREIGN KEY ("assignment_id") REFERENCES "course_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assignment_submissions" ADD CONSTRAINT "assignment_submissions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assignment_submissions" ADD CONSTRAINT "assignment_submissions_enrollment_id_fkey" FOREIGN KEY ("enrollment_id") REFERENCES "enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assignment_submissions" ADD CONSTRAINT "assignment_submissions_graded_by_id_fkey" FOREIGN KEY ("graded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "submission_files" ADD CONSTRAINT "submission_files_assignment_submission_id_fkey" FOREIGN KEY ("assignment_submission_id") REFERENCES "assignment_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "submission_files" ADD CONSTRAINT "submission_files_step_submission_id_fkey" FOREIGN KEY ("step_submission_id") REFERENCES "step_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "submission_files" ADD CONSTRAINT "submission_files_media_asset_id_fkey" FOREIGN KEY ("media_asset_id") REFERENCES "media_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_organization_id_id_product_type_fkey" FOREIGN KEY ("organization_id", "id", "product_type") REFERENCES "products"("organization_id", "id", "type") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_organization_id_author_id_fkey" FOREIGN KEY ("organization_id", "author_id") REFERENCES "memberships"("organization_id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_certificate_template_id_fkey" FOREIGN KEY ("certificate_template_id") REFERENCES "certificate_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_versions" ADD CONSTRAINT "project_versions_organization_id_project_id_fkey" FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_versions" ADD CONSTRAINT "project_versions_rubric_id_fkey" FOREIGN KEY ("rubric_id") REFERENCES "rubrics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_steps" ADD CONSTRAINT "project_steps_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_steps" ADD CONSTRAINT "project_steps_organization_id_project_version_id_fkey" FOREIGN KEY ("organization_id", "project_version_id") REFERENCES "project_versions"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_runs" ADD CONSTRAINT "project_runs_seller_organization_id_fkey" FOREIGN KEY ("seller_organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_runs" ADD CONSTRAINT "project_runs_seller_organization_id_project_id_fkey" FOREIGN KEY ("seller_organization_id", "project_id") REFERENCES "projects"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_runs" ADD CONSTRAINT "project_runs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_runs" ADD CONSTRAINT "project_runs_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_runs" ADD CONSTRAINT "project_runs_subscription_credit_id_fkey" FOREIGN KEY ("subscription_credit_id") REFERENCES "subscription_credits"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_runs" ADD CONSTRAINT "project_runs_license_id_fkey" FOREIGN KEY ("license_id") REFERENCES "licenses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_runs" ADD CONSTRAINT "project_runs_program_enrollment_id_fkey" FOREIGN KEY ("program_enrollment_id") REFERENCES "program_enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_runs" ADD CONSTRAINT "project_runs_project_id_project_version_id_fkey" FOREIGN KEY ("project_id", "project_version_id") REFERENCES "project_versions"("project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_day_credits" ADD CONSTRAINT "project_day_credits_project_run_id_fkey" FOREIGN KEY ("project_run_id") REFERENCES "project_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_day_credits" ADD CONSTRAINT "project_day_credits_project_run_id_project_review_id_fkey" FOREIGN KEY ("project_run_id", "project_review_id") REFERENCES "project_reviews"("project_run_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_day_credits" ADD CONSTRAINT "project_day_credits_refund_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "refunds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_day_credits" ADD CONSTRAINT "project_day_credits_given_by_id_fkey" FOREIGN KEY ("given_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mentor_assignments" ADD CONSTRAINT "mentor_assignments_project_run_id_fkey" FOREIGN KEY ("project_run_id") REFERENCES "project_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mentor_assignments" ADD CONSTRAINT "mentor_assignments_mentor_profile_id_fkey" FOREIGN KEY ("mentor_profile_id") REFERENCES "mentor_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mentor_assignments" ADD CONSTRAINT "mentor_assignments_assigned_by_id_fkey" FOREIGN KEY ("assigned_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "step_submissions" ADD CONSTRAINT "step_submissions_project_version_id_project_run_id_fkey" FOREIGN KEY ("project_version_id", "project_run_id") REFERENCES "project_runs"("project_version_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "step_submissions" ADD CONSTRAINT "step_submissions_project_version_id_project_step_id_fkey" FOREIGN KEY ("project_version_id", "project_step_id") REFERENCES "project_steps"("project_version_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rubrics" ADD CONSTRAINT "rubrics_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rubric_criteria" ADD CONSTRAINT "rubric_criteria_rubric_id_fkey" FOREIGN KEY ("rubric_id") REFERENCES "rubrics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rubric_levels" ADD CONSTRAINT "rubric_levels_criterion_id_fkey" FOREIGN KEY ("criterion_id") REFERENCES "rubric_criteria"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_reviews" ADD CONSTRAINT "project_reviews_project_run_id_fkey" FOREIGN KEY ("project_run_id") REFERENCES "project_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_reviews" ADD CONSTRAINT "project_reviews_project_run_id_step_submission_id_fkey" FOREIGN KEY ("project_run_id", "step_submission_id") REFERENCES "step_submissions"("project_run_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_reviews" ADD CONSTRAINT "project_reviews_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_reviews" ADD CONSTRAINT "project_reviews_project_run_id_mentor_assignment_id_fkey" FOREIGN KEY ("project_run_id", "mentor_assignment_id") REFERENCES "mentor_assignments"("project_run_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_reviews" ADD CONSTRAINT "project_reviews_project_run_id_live_session_id_fkey" FOREIGN KEY ("project_run_id", "live_session_id") REFERENCES "live_sessions"("project_run_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_reviews" ADD CONSTRAINT "project_reviews_project_run_id_kind_supersedes_review_id_fkey" FOREIGN KEY ("project_run_id", "kind", "supersedes_review_id") REFERENCES "project_reviews"("project_run_id", "kind", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_reviews" ADD CONSTRAINT "project_reviews_project_run_id_kind_second_mark_of_id_fkey" FOREIGN KEY ("project_run_id", "kind", "second_mark_of_id") REFERENCES "project_reviews"("project_run_id", "kind", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviewed_submissions" ADD CONSTRAINT "reviewed_submissions_project_run_id_project_review_id_fkey" FOREIGN KEY ("project_run_id", "project_review_id") REFERENCES "project_reviews"("project_run_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviewed_submissions" ADD CONSTRAINT "reviewed_submissions_project_run_id_step_submission_id_fkey" FOREIGN KEY ("project_run_id", "step_submission_id") REFERENCES "step_submissions"("project_run_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verdict_appeals" ADD CONSTRAINT "verdict_appeals_project_review_id_fkey" FOREIGN KEY ("project_review_id") REFERENCES "project_reviews"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verdict_appeals" ADD CONSTRAINT "verdict_appeals_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rubric_scores" ADD CONSTRAINT "rubric_scores_project_review_id_fkey" FOREIGN KEY ("project_review_id") REFERENCES "project_reviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rubric_scores" ADD CONSTRAINT "rubric_scores_rubric_criterion_id_fkey" FOREIGN KEY ("rubric_criterion_id") REFERENCES "rubric_criteria"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mentor_profiles" ADD CONSTRAINT "mentor_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mentor_profiles" ADD CONSTRAINT "mentor_profiles_vetted_by_id_fkey" FOREIGN KEY ("vetted_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prices" ADD CONSTRAINT "prices_product_id_product_type_fkey" FOREIGN KEY ("product_id", "product_type") REFERENCES "products"("id", "type") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prices" ADD CONSTRAINT "prices_product_id_cohort_id_fkey" FOREIGN KEY ("product_id", "cohort_id") REFERENCES "cohorts"("course_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_periods" ADD CONSTRAINT "price_periods_price_id_fkey" FOREIGN KEY ("price_id") REFERENCES "prices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carts" ADD CONSTRAINT "carts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carts" ADD CONSTRAINT "carts_converted_order_id_fkey" FOREIGN KEY ("converted_order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_cart_id_fkey" FOREIGN KEY ("cart_id") REFERENCES "carts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_product_id_product_type_fkey" FOREIGN KEY ("product_id", "product_type") REFERENCES "products"("id", "type") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_product_id_cohort_id_fkey" FOREIGN KEY ("product_id", "cohort_id") REFERENCES "cohorts"("course_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_scope_items" ADD CONSTRAINT "coupon_scope_items_coupon_id_fkey" FOREIGN KEY ("coupon_id") REFERENCES "coupons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_scope_items" ADD CONSTRAINT "coupon_scope_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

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
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_product_id_product_type_fkey" FOREIGN KEY ("product_id", "product_type") REFERENCES "products"("id", "type") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_product_id_cohort_id_fkey" FOREIGN KEY ("product_id", "cohort_id") REFERENCES "cohorts"("course_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_seller_organization_id_fkey" FOREIGN KEY ("seller_organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_seller_organization_id_product_id_product_type_fkey" FOREIGN KEY ("seller_organization_id", "product_id", "product_type") REFERENCES "products"("organization_id", "id", "type") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_product_id_price_id_fkey" FOREIGN KEY ("product_id", "price_id") REFERENCES "prices"("product_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_product_id_project_version_id_fkey" FOREIGN KEY ("product_id", "project_version_id") REFERENCES "project_versions"("project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_license_id_fkey" FOREIGN KEY ("license_id") REFERENCES "licenses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_reversed_by_id_fkey" FOREIGN KEY ("reversed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "external_refunds" ADD CONSTRAINT "external_refunds_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "external_refunds" ADD CONSTRAINT "external_refunds_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_disputes" ADD CONSTRAINT "payment_disputes_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_disputes" ADD CONSTRAINT "payment_disputes_staff_decided_by_id_fkey" FOREIGN KEY ("staff_decided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_plans" ADD CONSTRAINT "subscription_plans_id_product_type_fkey" FOREIGN KEY ("id", "product_type") REFERENCES "products"("id", "type") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plan_provider_refs" ADD CONSTRAINT "plan_provider_refs_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "subscription_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "subscription_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_credits" ADD CONSTRAINT "subscription_credits_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_license_id_fkey" FOREIGN KEY ("license_id") REFERENCES "licenses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_refund_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "refunds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_dispute_id_fkey" FOREIGN KEY ("dispute_id") REFERENCES "payment_disputes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_corrects_invoice_id_fkey" FOREIGN KEY ("corrects_invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proformas" ADD CONSTRAINT "proformas_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proformas" ADD CONSTRAINT "proformas_organization_id_license_id_fkey" FOREIGN KEY ("organization_id", "license_id") REFERENCES "licenses"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proformas" ADD CONSTRAINT "proformas_replaces_id_fkey" FOREIGN KEY ("replaces_id") REFERENCES "proformas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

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
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_dispute_id_fkey" FOREIGN KEY ("dispute_id") REFERENCES "payment_disputes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_payout_id_fkey" FOREIGN KEY ("payout_id") REFERENCES "payouts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_project_run_id_fkey" FOREIGN KEY ("project_run_id") REFERENCES "project_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_project_review_id_fkey" FOREIGN KEY ("project_review_id") REFERENCES "project_reviews"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_pool_redemption_id_fkey" FOREIGN KEY ("pool_redemption_id") REFERENCES "pool_redemptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "ledger_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_account_id_currency_fkey" FOREIGN KEY ("account_id", "currency") REFERENCES "ledger_accounts"("id", "currency") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_initiated_by_id_fkey" FOREIGN KEY ("initiated_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payout_items" ADD CONSTRAINT "payout_items_payout_id_account_id_fkey" FOREIGN KEY ("payout_id", "account_id") REFERENCES "payouts"("id", "account_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payout_items" ADD CONSTRAINT "payout_items_ledger_entry_id_account_id_fkey" FOREIGN KEY ("ledger_entry_id", "account_id") REFERENCES "ledger_entries"("id", "account_id") ON DELETE RESTRICT ON UPDATE CASCADE;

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
ALTER TABLE "program_items" ADD CONSTRAINT "program_items_product_id_product_type_fkey" FOREIGN KEY ("product_id", "product_type") REFERENCES "products"("id", "type") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "program_items" ADD CONSTRAINT "program_items_unlock_after_item_id_fkey" FOREIGN KEY ("unlock_after_item_id") REFERENCES "program_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "program_groups" ADD CONSTRAINT "program_groups_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "program_groups" ADD CONSTRAINT "program_groups_organization_id_program_id_fkey" FOREIGN KEY ("organization_id", "program_id") REFERENCES "programs"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_organization_id_program_id_fkey" FOREIGN KEY ("organization_id", "program_id") REFERENCES "programs"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "license_scope_items" ADD CONSTRAINT "license_scope_items_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "license_scope_items" ADD CONSTRAINT "license_scope_items_organization_id_license_id_fkey" FOREIGN KEY ("organization_id", "license_id") REFERENCES "licenses"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "license_scope_items" ADD CONSTRAINT "license_scope_items_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pool_redemptions" ADD CONSTRAINT "pool_redemptions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pool_redemptions" ADD CONSTRAINT "pool_redemptions_organization_id_license_id_fkey" FOREIGN KEY ("organization_id", "license_id") REFERENCES "licenses"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pool_redemptions" ADD CONSTRAINT "pool_redemptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pool_redemptions" ADD CONSTRAINT "pool_redemptions_product_id_product_type_fkey" FOREIGN KEY ("product_id", "product_type") REFERENCES "products"("id", "type") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pool_redemptions" ADD CONSTRAINT "pool_redemptions_enrollment_id_fkey" FOREIGN KEY ("enrollment_id") REFERENCES "enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pool_redemptions" ADD CONSTRAINT "pool_redemptions_project_run_id_fkey" FOREIGN KEY ("project_run_id") REFERENCES "project_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "license_seats" ADD CONSTRAINT "license_seats_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "license_seats" ADD CONSTRAINT "license_seats_organization_id_license_id_fkey" FOREIGN KEY ("organization_id", "license_id") REFERENCES "licenses"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "license_seats" ADD CONSTRAINT "license_seats_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "program_enrollments" ADD CONSTRAINT "program_enrollments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "program_enrollments" ADD CONSTRAINT "program_enrollments_organization_id_program_group_id_fkey" FOREIGN KEY ("organization_id", "program_group_id") REFERENCES "program_groups"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "program_enrollments" ADD CONSTRAINT "program_enrollments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "program_enrollments" ADD CONSTRAINT "program_enrollments_license_seat_id_fkey" FOREIGN KEY ("license_seat_id") REFERENCES "license_seats"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_exports" ADD CONSTRAINT "report_exports_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_exports" ADD CONSTRAINT "report_exports_organization_id_program_group_id_fkey" FOREIGN KEY ("organization_id", "program_group_id") REFERENCES "program_groups"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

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
ALTER TABLE "credentials" ADD CONSTRAINT "credentials_user_id_project_run_id_fkey" FOREIGN KEY ("user_id", "project_run_id") REFERENCES "project_runs"("user_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credentials" ADD CONSTRAINT "credentials_user_id_program_enrollment_id_fkey" FOREIGN KEY ("user_id", "program_enrollment_id") REFERENCES "program_enrollments"("user_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credentials" ADD CONSTRAINT "credentials_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "certificate_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portfolio_profiles" ADD CONSTRAINT "portfolio_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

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
ALTER TABLE "discussion_threads" ADD CONSTRAINT "discussion_threads_project_run_id_fkey" FOREIGN KEY ("project_run_id") REFERENCES "project_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discussion_threads" ADD CONSTRAINT "discussion_threads_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discussion_threads" ADD CONSTRAINT "discussion_threads_id_accepted_post_id_fkey" FOREIGN KEY ("id", "accepted_post_id") REFERENCES "discussion_posts"("thread_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "discussion_posts" ADD CONSTRAINT "discussion_posts_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "discussion_threads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discussion_posts" ADD CONSTRAINT "discussion_posts_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chats" ADD CONSTRAINT "chats_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chats" ADD CONSTRAINT "chats_organization_id_project_run_id_fkey" FOREIGN KEY ("organization_id", "project_run_id") REFERENCES "project_runs"("seller_organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chats" ADD CONSTRAINT "chats_organization_id_cohort_id_fkey" FOREIGN KEY ("organization_id", "cohort_id") REFERENCES "cohorts"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_members" ADD CONSTRAINT "chat_members_chat_id_fkey" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_members" ADD CONSTRAINT "chat_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_chat_id_fkey" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_reports" ADD CONSTRAINT "chat_reports_chat_id_fkey" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_reports" ADD CONSTRAINT "chat_reports_reporter_id_fkey" FOREIGN KEY ("reporter_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_reports" ADD CONSTRAINT "chat_reports_closed_by_id_fkey" FOREIGN KEY ("closed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_blocks" ADD CONSTRAINT "chat_blocks_blocker_id_fkey" FOREIGN KEY ("blocker_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_blocks" ADD CONSTRAINT "chat_blocks_blocked_id_fkey" FOREIGN KEY ("blocked_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_accounts" ADD CONSTRAINT "chat_accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "video_assets" ADD CONSTRAINT "video_assets_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "video_assets" ADD CONSTRAINT "video_assets_organization_id_target_lesson_id_fkey" FOREIGN KEY ("organization_id", "target_lesson_id") REFERENCES "lessons"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "video_assets" ADD CONSTRAINT "video_assets_organization_id_target_live_session_id_fkey" FOREIGN KEY ("organization_id", "target_live_session_id") REFERENCES "live_sessions"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "video_assets" ADD CONSTRAINT "video_assets_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outbox_emails" ADD CONSTRAINT "outbox_emails_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outbox_emails" ADD CONSTRAINT "outbox_emails_invitation_id_fkey" FOREIGN KEY ("invitation_id") REFERENCES "invitations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_decisions" ADD CONSTRAINT "content_decisions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_decisions" ADD CONSTRAINT "content_decisions_organization_id_course_id_fkey" FOREIGN KEY ("organization_id", "course_id") REFERENCES "courses"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_decisions" ADD CONSTRAINT "content_decisions_organization_id_project_id_fkey" FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_decisions" ADD CONSTRAINT "content_decisions_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_changes" ADD CONSTRAINT "content_changes_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_changes" ADD CONSTRAINT "content_changes_organization_id_course_id_fkey" FOREIGN KEY ("organization_id", "course_id") REFERENCES "courses"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_changes" ADD CONSTRAINT "content_changes_organization_id_project_id_fkey" FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_changes" ADD CONSTRAINT "content_changes_last_changed_by_id_fkey" FOREIGN KEY ("last_changed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_changes" ADD CONSTRAINT "content_changes_seen_by_id_fkey" FOREIGN KEY ("seen_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "complaints" ADD CONSTRAINT "complaints_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "complaints" ADD CONSTRAINT "complaints_closed_by_id_fkey" FOREIGN KEY ("closed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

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
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "feature_flags" ADD CONSTRAINT "feature_flags_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ═══════════════════════════════════════════════════════════════════════════════════════════════
-- Hand-written invariants
--
-- Everything below is part of the schema contract but cannot be expressed in prisma/schema.prisma:
-- CHECK constraints, expression and NULLS NOT DISTINCT uniques, full-text indexes, triggers, reference
-- rows, row-level security and privileges. The integration tests assert them, first of all
-- tests/integration/schema.test.ts, schema-rules.test.ts, ledger-immutability.test.ts and data-model.test.ts.
-- Requires PostgreSQL 15 or later (NULLS NOT DISTINCT).
--
-- Order: rules of one row (1 to 5), search (6), functions and triggers (7 to 12), reference rows (13),
-- and access last (14), because it closes every table and function made above it.
--
-- Three rules compare an enum as text ("status"::text). The migrations before the clean start had to write
-- them so, and they are kept word for word: the comparison in CI proves that nothing changed (ADR 0035).
-- ═══════════════════════════════════════════════════════════════════════════════════════════════

-- ─── 1. Uniqueness Prisma cannot express ─────────────────────────────────────────────────────────

-- One enrollment per (user, course, cohort), with a NULL cohort (self-paced) counted as a value.
DROP INDEX "enrollments_user_id_course_id_cohort_id_key";
CREATE UNIQUE INDEX "enrollments_user_id_course_id_cohort_id_key"
  ON "enrollments" ("user_id", "course_id", "cohort_id") NULLS NOT DISTINCT;

-- A plan has no seller, and two plans still can't share a code.
DROP INDEX "products_organization_id_type_slug_key";
CREATE UNIQUE INDEX "products_organization_id_type_slug_key"
  ON "products" ("organization_id", "type", "slug") NULLS NOT DISTINCT;

-- At most one active price per product, cohort, currency, region, interval and mentor level, with NULLs counted as
-- values. Checkout reads the active price with findFirst, so two would make the charged amount arbitrary.
DROP INDEX "prices_one_active_key";
CREATE UNIQUE INDEX "prices_one_active_key"
  ON "prices" ("product_id", "cohort_id", "currency", "region", "interval", "mentor_level")
  NULLS NOT DISTINCT WHERE "active";

-- Coupon codes ignore capitals.
CREATE UNIQUE INDEX "coupons_code_ci_key" ON "coupons" (lower("code"));

-- ─── 2. What a row is about: the reference that is set matches its type ──────────────────────────

-- Each table holds one type, so with the keys above a product can't be two things, or have a row of another type.
ALTER TABLE "courses" ADD CONSTRAINT "courses_product_type_fixed" CHECK ("product_type" = 'COURSE');
ALTER TABLE "projects" ADD CONSTRAINT "projects_product_type_fixed" CHECK ("product_type" = 'PROJECT');
ALTER TABLE "subscription_plans" ADD CONSTRAINT "subscription_plans_product_type_fixed" CHECK ("product_type" = 'PLAN');

ALTER TABLE "products" ADD CONSTRAINT "products_seller_matches_type"
  CHECK (("type" = 'PLAN') = ("organization_id" IS NULL));
-- A project on sale has a version that is. It never waits for staff itself: its open version does.
ALTER TABLE "products" ADD CONSTRAINT "projects_on_sale_has_version" CHECK (
  "type" <> 'PROJECT' OR ("status" <> 'IN_REVIEW' AND ("status" <> 'PUBLISHED' OR "published_version_id" IS NOT NULL))
);
ALTER TABLE "products" ADD CONSTRAINT "products_project_has_summary" CHECK ("type" <> 'PROJECT' OR "summary" IS NOT NULL);

-- A price, a cart line and an order line name a product and, for a seat, one of that product's cohorts.
ALTER TABLE "prices" ADD CONSTRAINT "prices_cohort_only_on_course" CHECK ("cohort_id" IS NULL OR "product_type" = 'COURSE');
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_cohort_only_on_course" CHECK ("cohort_id" IS NULL OR "product_type" = 'COURSE');
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_cohort_only_on_course" CHECK ("cohort_id" IS NULL OR "product_type" = 'COURSE');
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_version_matches_type" CHECK (("product_type" = 'PROJECT') = ("project_version_id" IS NOT NULL));
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_seller_matches_type" CHECK (("product_type" = 'PLAN') = ("seller_organization_id" IS NULL));

-- What a programme holds, what credit paid for and what a coupon is limited to.
ALTER TABLE "program_items" ADD CONSTRAINT "program_items_no_plan" CHECK ("product_type" <> 'PLAN');
ALTER TABLE "pool_redemptions" ADD CONSTRAINT "pool_redemptions_no_plan" CHECK ("product_type" <> 'PLAN');
ALTER TABLE "coupon_scope_items" ADD CONSTRAINT "coupon_scope_items_target_matches_kind" CHECK (
  num_nonnulls("item_type", "product_id", "organization_id") = 1 AND
  CASE "kind" WHEN 'ITEM_TYPE' THEN "item_type" IS NOT NULL
              WHEN 'PRODUCT' THEN "product_id" IS NOT NULL
              ELSE "organization_id" IS NOT NULL END
);

ALTER TABLE "credentials" ADD CONSTRAINT "credentials_source_matches_kind" CHECK (
  ("kind" = 'COURSE'  AND "course_id"             IS NOT NULL AND num_nonnulls("project_run_id", "program_enrollment_id") = 0) OR
  ("kind" = 'PROJECT' AND "project_run_id"        IS NOT NULL AND num_nonnulls("course_id", "enrollment_id", "program_enrollment_id") = 0) OR
  ("kind" = 'PROGRAM' AND "program_enrollment_id" IS NOT NULL AND num_nonnulls("course_id", "enrollment_id", "project_run_id") = 0)
);
ALTER TABLE "submission_files" ADD CONSTRAINT "submission_files_exactly_one_parent"
  CHECK (num_nonnulls("assignment_submission_id", "step_submission_id") = 1);
ALTER TABLE "payments" ADD CONSTRAINT "payments_exactly_one_target"
  CHECK (num_nonnulls("order_id", "subscription_id", "license_id") = 1);
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_exactly_one_owner"
  CHECK (num_nonnulls("user_id", "organization_id") = 1);
ALTER TABLE "carts" ADD CONSTRAINT "carts_has_owner"
  CHECK (num_nonnulls("user_id", "anonymous_id") >= 1);
ALTER TABLE "license_seats" ADD CONSTRAINT "license_seats_has_holder"
  CHECK (num_nonnulls("user_id", "invite_email") >= 1);
ALTER TABLE "chats" ADD CONSTRAINT "chats_exactly_one_subject"
  CHECK (num_nonnulls("project_run_id", "cohort_id") = 1);
ALTER TABLE "chat_blocks" ADD CONSTRAINT "chat_blocks_not_oneself"
  CHECK ("blocker_id" <> "blocked_id");
ALTER TABLE "content_decisions" ADD CONSTRAINT "content_decisions_exactly_one_item"
  CHECK (num_nonnulls("course_id", "project_id") = 1);
-- Neither a course nor a project means the organization itself.
ALTER TABLE "content_changes" ADD CONSTRAINT "content_changes_at_most_one_item"
  CHECK (num_nonnulls("course_id", "project_id") <= 1);
ALTER TABLE "content_changes" ADD CONSTRAINT "content_changes_has_kinds" CHECK (coalesce(cardinality("kinds"), 0) > 0);
-- A reminder goes to an account or to the address of an invitation, never to both or to nobody.
ALTER TABLE "outbox_emails" ADD CONSTRAINT "outbox_emails_exactly_one_recipient"
  CHECK (num_nonnulls("user_id", "invitation_id") = 1);
ALTER TABLE "discussion_threads" ADD CONSTRAINT "discussion_threads_scope_matches_type" CHECK (
  ("scope_type" = 'COURSE'      AND "course_id"      IS NOT NULL) OR
  ("scope_type" = 'COHORT'      AND "cohort_id"      IS NOT NULL) OR
  ("scope_type" = 'LESSON'      AND "lesson_id"      IS NOT NULL) OR
  ("scope_type" = 'PROJECT'     AND "project_id"     IS NOT NULL) OR
  ("scope_type" = 'PROJECT_RUN' AND "project_run_id" IS NOT NULL)
);
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_storage_location" CHECK (
  ("storage" = 'SUPABASE'     AND "bucket" IS NOT NULL AND "path" IS NOT NULL) OR
  ("storage" = 'EXTERNAL_URL' AND "url"    IS NOT NULL)
);
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_owner_matches_kind" CHECK (
  ("owner_kind" = 'PLATFORM'     AND num_nonnulls("organization_id", "mentor_profile_id", "user_id") = 0
                                 AND "kind"::text IN ('GATEWAY_CLEARING', 'PLATFORM_REVENUE', 'TAX_PAYABLE', 'REFUNDS_PAYABLE', 'TAX_DEDUCTED')) OR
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
  ("source" = 'PURCHASE'     AND "order_item_id"         IS NOT NULL AND num_nonnulls("subscription_id", "license_id", "program_enrollment_id", "granted_by_id") = 0) OR
  ("source" = 'SUBSCRIPTION' AND "subscription_id"       IS NOT NULL AND num_nonnulls("order_item_id", "license_id", "program_enrollment_id", "granted_by_id") = 0) OR
  ("source" = 'ORG_LICENSE'  AND "license_id"            IS NOT NULL AND num_nonnulls("order_item_id", "subscription_id", "program_enrollment_id", "granted_by_id") = 0) OR
  ("source" = 'PROGRAM'      AND "program_enrollment_id" IS NOT NULL AND num_nonnulls("order_item_id", "subscription_id", "granted_by_id") = 0) OR
  ("source" = 'FREE'         AND num_nonnulls("order_item_id", "subscription_id", "license_id", "program_enrollment_id", "granted_by_id") = 0) OR
  ("source" = 'ADMIN_GRANT'  AND "granted_by_id"         IS NOT NULL AND num_nonnulls("order_item_id", "subscription_id", "license_id", "program_enrollment_id") = 0)
);
ALTER TABLE "enrollment_grants" ADD CONSTRAINT "enrollment_grants_window_and_end" CHECK (
  ("expires_at" IS NULL OR "expires_at" > "starts_at") AND
  ("revoked_at" IS NULL) = ("revoke_reason" IS NULL)
);

-- A project run carries exactly the reference its source names; only a PROGRAM run may name a licence too.
ALTER TABLE "project_runs" ADD CONSTRAINT "project_runs_reference_matches_source" CHECK (
  ("source" = 'PURCHASE'            AND "order_item_id"          IS NOT NULL AND num_nonnulls("subscription_credit_id", "license_id", "program_enrollment_id") = 0) OR
  ("source" = 'SUBSCRIPTION_CREDIT' AND "subscription_credit_id" IS NOT NULL AND num_nonnulls("order_item_id", "license_id", "program_enrollment_id") = 0) OR
  ("source" = 'ORG_LICENSE'         AND "license_id"             IS NOT NULL AND num_nonnulls("order_item_id", "subscription_credit_id", "program_enrollment_id") = 0) OR
  ("source" = 'PROGRAM'             AND "program_enrollment_id"  IS NOT NULL AND num_nonnulls("order_item_id", "subscription_credit_id") = 0) OR
  ("source" = 'ADMIN_GRANT'         AND num_nonnulls("order_item_id", "subscription_credit_id", "license_id", "program_enrollment_id") = 0)
);

-- A live session names what it is for, ends after it starts, and an external one has a web link to join.
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_target_matches_purpose" CHECK (
  ("purpose" = 'COHORT_CLASS'      AND "cohort_id" IS NOT NULL AND "course_id" IS NOT NULL AND num_nonnulls("project_run_id", "program_group_id") = 0) OR
  ("purpose" = 'MENTOR_CHECKPOINT' AND "project_run_id" IS NOT NULL AND num_nonnulls("course_id", "cohort_id", "program_group_id") = 0) OR
  ("purpose" = 'DEFENSE'           AND "project_run_id" IS NOT NULL AND num_nonnulls("course_id", "cohort_id", "program_group_id") = 0) OR
  ("purpose" = 'PROGRAM_SESSION'   AND "program_group_id" IS NOT NULL AND num_nonnulls("course_id", "cohort_id", "project_run_id") = 0)
);
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_ends_after_start"
  CHECK ("scheduled_end_at" > "scheduled_start_at");
ALTER TABLE "live_sessions" ADD CONSTRAINT "live_sessions_join_link" CHECK (
  ("join_url" IS NULL OR "join_url" ~* '^https?://') AND
  ("provider" <> 'EXTERNAL_LINK' OR "join_url" IS NOT NULL)
);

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

-- An upload is for one lesson or one class.
ALTER TABLE "video_assets" ADD CONSTRAINT "video_assets_one_target"
  CHECK (num_nonnulls("target_lesson_id", "target_live_session_id") <= 1);
ALTER TABLE "video_assets" ADD CONSTRAINT "video_assets_failure_matches_status"
  CHECK ("failure" IS NULL OR "status" = 'FAILED');

-- Money that moved through the gateway says in which account, test or live; a manual or free row has none.
ALTER TABLE "payments" ADD CONSTRAINT "payments_mode_matches_provider"
  CHECK (("provider" = 'RAZORPAY') = ("mode" IS NOT NULL));
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_mode_matches_provider"
  CHECK (("provider" = 'RAZORPAY') = ("mode" IS NOT NULL));
ALTER TABLE "webhook_events" ADD CONSTRAINT "webhook_events_mode_matches_provider"
  CHECK (("provider" = 'RAZORPAY') = ("mode" IS NOT NULL));

-- An invoice is for exactly one order, subscription or licence. A credit note answers one refund, one lost dispute or
-- one contract payment taken back.
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_exactly_one_target"
  CHECK (num_nonnulls("order_id", "subscription_id", "license_id") = 1);
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_credit_note_has_cause"
  CHECK (num_nonnulls("refund_id", "dispute_id") + "is_reversal"::int = CASE WHEN "kind" = 'CREDIT_NOTE' THEN 1 ELSE 0 END AND
         ("kind" = 'CREDIT_NOTE') = ("corrects_invoice_id" IS NOT NULL) AND
         (NOT "is_reversal" OR "payment_id" IS NOT NULL));
-- Only the credit note of a refund can turn out to be for nothing.
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_only_refund_note_voided"
  CHECK ("voided_at" IS NULL OR "refund_id" IS NOT NULL);

-- Which links each kind of ledger transaction has: first what it must name, then what it must not. An ADJUSTMENT stays
-- open to later corrections, but it never names a review or a redemption. A kind that is not listed is refused, so a new
-- one has to be added here.
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_links_match_kind" CHECK (
  CASE "kind"
    WHEN 'SALE' THEN
      num_nulls("payment_id", "order_item_id") = 0 AND
      num_nonnulls("refund_id", "dispute_id", "payout_id", "subscription_id", "project_run_id", "project_review_id", "pool_redemption_id") = 0
    WHEN 'CONTRACT_PAYMENT' THEN
      "payment_id" IS NOT NULL AND
      num_nonnulls("order_item_id", "refund_id", "dispute_id", "payout_id", "subscription_id", "project_run_id", "project_review_id", "pool_redemption_id") = 0
    WHEN 'CONTRACT_PAYMENT_REVERSAL' THEN
      "payment_id" IS NOT NULL AND
      num_nonnulls("order_item_id", "refund_id", "dispute_id", "payout_id", "subscription_id", "project_run_id", "project_review_id", "pool_redemption_id") = 0
    -- A project taken from the pool names its run too.
    WHEN 'POOL_REDEMPTION' THEN
      "pool_redemption_id" IS NOT NULL AND
      num_nonnulls("payment_id", "order_item_id", "refund_id", "dispute_id", "payout_id", "subscription_id", "project_review_id") = 0
    WHEN 'SUBSCRIPTION_SALE' THEN
      num_nulls("payment_id", "subscription_id") = 0 AND
      num_nonnulls("order_item_id", "refund_id", "dispute_id", "payout_id", "project_run_id", "project_review_id", "pool_redemption_id") = 0
    WHEN 'REFUND' THEN
      num_nulls("payment_id", "order_item_id", "refund_id") = 0 AND
      num_nonnulls("dispute_id", "payout_id", "subscription_id", "project_run_id", "project_review_id", "pool_redemption_id") = 0
    -- It takes back either an order item or a subscription charge.
    WHEN 'CHARGEBACK' THEN
      num_nulls("payment_id", "dispute_id") = 0 AND
      num_nonnulls("order_item_id", "subscription_id") = 1 AND
      num_nonnulls("refund_id", "payout_id", "project_run_id", "project_review_id", "pool_redemption_id") = 0
    WHEN 'MENTOR_FEE' THEN
      num_nulls("project_review_id", "project_run_id") = 0 AND
      num_nonnulls("payment_id", "order_item_id", "refund_id", "dispute_id", "payout_id", "subscription_id", "pool_redemption_id") = 0
    WHEN 'PAYOUT' THEN
      "payout_id" IS NOT NULL AND
      num_nonnulls("payment_id", "order_item_id", "refund_id", "dispute_id", "subscription_id", "project_run_id", "project_review_id", "pool_redemption_id") = 0
    WHEN 'ADJUSTMENT' THEN
      ("refund_id" IS NULL OR "order_item_id" IS NOT NULL) AND
      num_nonnulls("project_review_id", "pool_redemption_id") = 0
    ELSE false
  END
);
ALTER TABLE "mentor_fee_rates" ADD CONSTRAINT "mentor_fee_rates_human_reviews_only"
  CHECK ("review_kind" <> 'AI_FIRST_PASS');

-- Recording consent is per session, and what an organization can see is answered per organization; every other purpose
-- is neither.
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_session_matches_purpose"
  CHECK (("purpose" = 'SESSION_RECORDING') = ("live_session_id" IS NOT NULL));
ALTER TABLE "consent_records" ADD CONSTRAINT "consent_records_organization_matches_purpose"
  CHECK (("purpose"::text = 'ORGANIZATION_ACCESS') = ("organization_id" IS NOT NULL));

-- Coupons: percent coupons carry a rate, fixed coupons an amount and currency.
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_discount_matches_type" CHECK (
  ("discount_type" = 'PERCENT'      AND "percent_bps" BETWEEN 1 AND 10000 AND "amount_minor" IS NULL) OR
  ("discount_type" = 'FIXED_AMOUNT' AND "amount_minor" > 0 AND "currency" IS NOT NULL AND "percent_bps" IS NULL)
);

-- A free trial asks for nothing, and each kind of licence has only the columns that it uses.
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_trial_is_free" CHECK (
  "basis" = 'PAID' OR
  ("kind" <> 'CREDIT_POOL' AND "seats" > 0 AND
   num_nonnulls("contract_value_minor", "confirmed_value_minor", "activation_override_reason", "purchase_order_ref") = 0)
);
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_shape_matches_kind" CHECK (
  ("kind" = 'PROGRAM') = ("program_id" IS NOT NULL) AND
  (NOT "scope_all" OR "kind" = 'CATALOG') AND
  ("credit_allowance_minor" = 0 OR "kind" = 'CREDIT_POOL')
);

-- An organization can sell, buy, or wait for an approval of one of the two (ADR 0028).
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_has_a_side"
  CHECK ("sell_status" <> 'NONE' OR "buy_status" <> 'NONE');
-- For now. An owner or admin also counts as a teacher, and the notice of a college promises that its administrators don't
-- see marks. Drop this one rule when those roles are separate (ADR 0028).
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_one_side_for_now"
  CHECK ("sell_status" = 'NONE' OR "buy_status" = 'NONE');
-- The platform's own organization sells, and its legal details have one home, `platform_settings`.
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_platform_sells"
  CHECK (NOT "is_platform" OR "sell_status" <> 'NONE');
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_platform_details_in_settings" CHECK (
  NOT "is_platform" OR num_nonnulls("gstin", "state_code", "legal_name", "billing_address") = 0
);

-- Exactly one settings row.
ALTER TABLE "platform_settings" ADD CONSTRAINT "platform_settings_single_row" CHECK ("id" = 1);

-- ─── 3. A status agrees with its dates and people ────────────────────────────────────────────────

ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_completed_has_date"
  CHECK (("status" = 'COMPLETED') = ("completed_at" IS NOT NULL));
-- Nobody grades their own homework. A quiz is marked by the system, so it has no grader.
ALTER TABLE "assignment_submissions" ADD CONSTRAINT "assignment_submissions_graded_by_someone_else"
  CHECK ("graded_by_id" <> "user_id");

-- A reopened project run loses both its completion date and its result.
ALTER TABLE "project_runs" ADD CONSTRAINT "project_runs_result_matches_status" CHECK (
  num_nonnulls("completed_at", "final_score_bps") = CASE WHEN "status" IN ('PASSED', 'FAILED') THEN 2 ELSE 0 END
);
-- A report is about a kickoff that had a time, so a cancelled one has none.
ALTER TABLE "project_runs" ADD CONSTRAINT "project_runs_kickoff_outcome_has_time"
  CHECK ("kickoff_outcome" IS NULL OR "mentor_kickoff_at" IS NOT NULL);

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
-- An appeal is open until someone decides it, and declining it says why.
ALTER TABLE "verdict_appeals" ADD CONSTRAINT "verdict_appeals_decision_complete" CHECK (
  num_nonnulls("decided_at", "decided_by_id") = CASE WHEN "status" = 'OPEN' THEN 0 ELSE 2 END AND
  ("status" = 'DECLINED') = ("decision_note" IS NOT NULL AND btrim("decision_note") <> '')
);

-- Days added to a due date. A wait names its days, and time that was given has none.
ALTER TABLE "project_day_credits" ADD CONSTRAINT "project_day_credits_days_positive" CHECK ("days" > 0);
ALTER TABLE "project_day_credits" ADD CONSTRAINT "project_day_credits_wait_has_days" CHECK (
  CASE WHEN "reason" IN ('LATE_REVIEW', 'NO_MENTOR', 'MISSED_KICKOFF', 'REFUND_HOLD')
    THEN num_nulls("from_day", "to_day") = 0 AND "days" = "to_day" - "from_day" + 1
    ELSE num_nonnulls("from_day", "to_day") = 0 END
);
-- Nullable for a final marking, but never the wrong kind of cause.
ALTER TABLE "project_day_credits" ADD CONSTRAINT "project_day_credits_cause_matches_reason" CHECK (
  ("project_review_id" IS NULL OR "reason" IN ('LATE_REVIEW', 'TIME_TO_FIX')) AND
  ("refund_id" IS NULL OR "reason" = 'REFUND_HOLD') AND
  ("reason" <> 'TIME_TO_FIX' OR "project_review_id" IS NOT NULL)
);
ALTER TABLE "project_day_credits" ADD CONSTRAINT "project_day_credits_only_kickoff_taken_back"
  CHECK ("taken_back_at" IS NULL OR "reason" = 'MISSED_KICKOFF');

ALTER TABLE "licenses" ADD CONSTRAINT "licenses_active_has_time"
  CHECK ("status" <> 'ACTIVE' OR "activated_at" IS NOT NULL);
ALTER TABLE "license_seats" ADD CONSTRAINT "license_seats_status_matches_dates" CHECK (
  ("status" <> 'ACTIVATED' OR num_nulls("user_id", "activated_at") = 0) AND
  ("status" = 'REVOKED') = ("revoked_at" IS NOT NULL)
);
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_answer_matches_status" CHECK (
  ("status" = 'ACCEPTED') = ("accepted_by_id" IS NOT NULL) AND
  ("status" NOT IN ('ACCEPTED', 'DECLINED') OR "responded_at" IS NOT NULL)
);
-- The name and email an organization keeps of someone who left: both or neither.
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_left_name_with_email"
  CHECK (("left_name" IS NULL) = ("left_email" IS NULL));

ALTER TABLE "orders" ADD CONSTRAINT "orders_paid_has_date"
  CHECK (("status" IN ('PAID', 'PARTIALLY_REFUNDED', 'REFUNDED')) = ("paid_at" IS NOT NULL));
-- A contract payment taken back keeps the date it was received, and says when, by whom and why it was taken back.
ALTER TABLE "payments" ADD CONSTRAINT "payments_captured_has_date"
  CHECK (("status" IN ('CREATED', 'FAILED')) = ("captured_at" IS NULL));
ALTER TABLE "payments" ADD CONSTRAINT "payments_reversal_complete" CHECK (
  num_nonnulls("reversed_at", "reversed_by_id", "reversal_reason") = CASE WHEN "status"::text = 'REVERSED' THEN 3 ELSE 0 END AND
  ("status"::text <> 'REVERSED' OR ("license_id" IS NOT NULL AND "provider" = 'MANUAL'))
);
-- A refund can still fail at the bank after it was processed, and then keeps the date. Only a refund that failed can stop
-- being owed without being paid.
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_processed_has_date" CHECK (
  ("status" <> 'PROCESSED' OR "processed_at" IS NOT NULL) AND
  ("processed_at" IS NULL OR "status" IN ('PROCESSED', 'FAILED'))
);
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_only_failed_closed"
  CHECK ("failure_closed_at" IS NULL OR "status" = 'FAILED');
-- A paid payout has its date and the bank reference it was paid under, without stray spaces that would defeat its unique.
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_paid_has_date"
  CHECK ("status" <> 'PAID' OR "processed_at" IS NOT NULL);
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_reference_present" CHECK (
  ("status" <> 'PAID' OR "provider_ref" IS NOT NULL) AND
  ("provider_ref" IS NULL OR ("provider_ref" <> '' AND "provider_ref" = btrim("provider_ref")))
);

-- A dispute has a decision date exactly when it is decided, no payment exactly when staff must find it, and is
-- settled only when a payment of ours was lost, or when staff found that the customer has the money.
ALTER TABLE "payment_disputes" ADD CONSTRAINT "payment_disputes_is_gateway" CHECK ("provider" = 'RAZORPAY');
ALTER TABLE "payment_disputes" ADD CONSTRAINT "payment_disputes_decided_when_final"
  CHECK (("status" IN ('WON', 'LOST', 'CLOSED')) = ("decided_at" IS NOT NULL));
ALTER TABLE "payment_disputes" ADD CONSTRAINT "payment_disputes_unknown_payment_flagged"
  CHECK (("payment_id" IS NULL) = ("staff_reason" IS NOT DISTINCT FROM 'UNKNOWN_PAYMENT'));
ALTER TABLE "payment_disputes" ADD CONSTRAINT "payment_disputes_settled_when_lost"
  CHECK (("settled_at" IS NULL AND "settled_minor" IS NULL) OR
         ("settled_at" IS NOT NULL AND "settled_minor" > 0 AND "payment_id" IS NOT NULL AND
          ("status" = 'LOST' OR "staff_decision" IS NOT DISTINCT FROM 'MONEY_RETURNED')));
-- Staff decide only what was stopped for them after Razorpay's own decision, and say who, when and why.
ALTER TABLE "payment_disputes" ADD CONSTRAINT "payment_disputes_staff_decision_complete" CHECK (
  num_nonnulls("staff_decision", "staff_decided_at", "staff_decided_by_id", "staff_note") = 0 OR
  (num_nulls("staff_decision", "staff_decided_at", "staff_decided_by_id", "staff_note", "staff_reason",
             "decided_at", "payment_id") = 0 AND btrim("staff_note") <> '')
);

-- An open complaint is not closed by anyone, an answered one has its answer, and nothing is answered as spam.
ALTER TABLE "complaints" ADD CONSTRAINT "complaints_status_matches_facts" CHECK (
  ("status" IN ('CLOSED', 'SPAM')) = ("closed_at" IS NOT NULL)
  AND ("closed_at" IS NULL) = ("closed_by_id" IS NULL)
  AND ("status" = 'CLOSED') = ("answer" IS NOT NULL)
  AND ("status" NOT IN ('ACKNOWLEDGED', 'CLOSED') OR "acknowledged_at" IS NOT NULL)
  AND ("status" <> 'OPEN' OR "acknowledged_at" IS NULL)
  AND ("answer_sent_at" IS NULL OR "status" = 'CLOSED')
);
-- A report is closed by somebody, at a time.
ALTER TABLE "chat_reports" ADD CONSTRAINT "chat_reports_closed_by_someone"
  CHECK (("closed_at" IS NULL) = ("closed_by_id" IS NULL));
ALTER TABLE "content_changes" ADD CONSTRAINT "content_changes_seen_by_someone"
  CHECK (("seen_at" IS NULL) = ("seen_by_id" IS NULL));
ALTER TABLE "content_decisions" ADD CONSTRAINT "content_decisions_has_reason" CHECK (btrim("reason") <> '');

-- Resend forgets an idempotency key after 24 hours. Every attempt falls between these two times, so no retry can
-- come after that and send the message twice.
ALTER TABLE "outbox_emails" ADD CONSTRAINT "outbox_emails_useful_within_a_day"
  CHECK ("useful_until" > "due_at" AND "useful_until" - "due_at" <= INTERVAL '24 hours' AND "next_attempt_at" >= "due_at");
ALTER TABLE "outbox_emails" ADD CONSTRAINT "outbox_emails_attempts_recorded"
  CHECK ("attempts" >= 0 AND ("attempts" > 0) = ("last_attempt_at" IS NOT NULL));
ALTER TABLE "outbox_emails" ADD CONSTRAINT "outbox_emails_sent_has_time"
  CHECK (("status" = 'SENT') = ("sent_at" IS NOT NULL));

-- ─── 4. Money ────────────────────────────────────────────────────────────────────────────────────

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
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_quantity_positive" CHECK ("quantity" > 0);
ALTER TABLE "payments" ADD CONSTRAINT "payments_amount_nonnegative" CHECK ("amount_minor" >= 0);
-- Only a contract payment, recorded by hand, can have income tax deducted from it.
ALTER TABLE "payments" ADD CONSTRAINT "payments_tax_deducted_on_contracts"
  CHECK ("tax_deducted_minor" = 0 OR
         ("tax_deducted_minor" > 0 AND "license_id" IS NOT NULL AND "provider" = 'MANUAL'));
ALTER TABLE "payment_disputes" ADD CONSTRAINT "payment_disputes_amounts_valid"
  CHECK ("amount_minor" > 0 AND "amount_deducted_minor" >= 0);
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_amount_positive" CHECK ("amount_minor" > 0);
ALTER TABLE "external_refunds" ADD CONSTRAINT "external_refunds_amount_positive" CHECK ("amount_minor" > 0);
ALTER TABLE "coupon_redemptions" ADD CONSTRAINT "coupon_redemptions_discount_nonnegative" CHECK ("discount_minor" >= 0);
ALTER TABLE "pool_redemptions" ADD CONSTRAINT "pool_redemptions_amount_positive" CHECK ("amount_minor" > 0);
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_values_valid"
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

-- A proforma asks for money, has a number that no invoice can have, and shows GST only when the supplier is registered.
ALTER TABLE "proformas" ADD CONSTRAINT "proformas_number_format" CHECK ("number" ~ '^PRO-[0-9]{4}-[0-9]{6,7}$');
ALTER TABLE "proformas" ADD CONSTRAINT "proformas_amounts_valid"
  CHECK ("total_minor" > 0 AND "tax_minor" >= 0 AND "tax_minor" < "total_minor" AND "tax_rate_bps" BETWEEN 0 AND 10000);
ALTER TABLE "proformas" ADD CONSTRAINT "proformas_tax_matches_supplier"
  CHECK ("seller_gstin" IS NOT NULL OR ("tax_minor" = 0 AND "tax_rate_bps" = 0));
ALTER TABLE "proformas" ADD CONSTRAINT "proformas_replaces_another"
  CHECK ("replaces_id" IS NULL OR "replaces_id" <> "id");
ALTER TABLE "proformas" ADD CONSTRAINT "proformas_reminded_after_sent"
  CHECK ("reminded_at" IS NULL OR "sent_at" IS NOT NULL);

-- Currency codes are upper-case ISO 4217, so 'inr' cannot open a second set of ledger accounts.
ALTER TABLE "carts" ADD CONSTRAINT "carts_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "external_refunds" ADD CONSTRAINT "external_refunds_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "mentor_assignments" ADD CONSTRAINT "mentor_assignments_currency_format" CHECK ("fee_currency" ~ '^[A-Z]{3}$');
ALTER TABLE "mentor_fee_rates" ADD CONSTRAINT "mentor_fee_rates_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "orders" ADD CONSTRAINT "orders_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "payment_disputes" ADD CONSTRAINT "payment_disputes_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "payments" ADD CONSTRAINT "payments_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "plan_provider_refs" ADD CONSTRAINT "plan_provider_refs_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "prices" ADD CONSTRAINT "prices_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "proformas" ADD CONSTRAINT "proformas_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');

-- ─── 5. Formats and ranges ───────────────────────────────────────────────────────────────────────

-- Addresses are compared exactly, so they are stored one way.
ALTER TABLE "users" ADD CONSTRAINT "users_email_lower_case" CHECK ("email" = lower("email"));
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_email_lower_case" CHECK ("email" = lower("email"));
ALTER TABLE "license_seats" ADD CONSTRAINT "license_seats_invite_email_lower_case"
  CHECK ("invite_email" = lower("invite_email"));
ALTER TABLE "complaints" ADD CONSTRAINT "complaints_email_lower_case" CHECK ("email" = lower("email"));

ALTER TABLE "mentor_assignments" ADD CONSTRAINT "mentor_assignments_kickoff_link"
  CHECK ("kickoff_url" IS NULL OR "kickoff_url" ~* '^https://');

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
-- The bank account is complete or absent, so a proforma never shows half of one, and says since when it is this one.
ALTER TABLE "platform_settings" ADD CONSTRAINT "platform_settings_bank_complete" CHECK (
  num_nulls("bank_account_name", "bank_name", "bank_account_number", "bank_ifsc", "bank_changed_at") IN (0, 5) AND
  ("bank_account_number" IS NULL OR "bank_account_number" ~ '^[0-9]{6,18}$') AND
  ("bank_ifsc" IS NULL OR "bank_ifsc" ~ '^[A-Z]{4}0[A-Z0-9]{6}$')
);
ALTER TABLE "platform_settings" ADD CONSTRAINT "platform_settings_trial_limits"
  CHECK ("trial_max_students" BETWEEN 1 AND 500 AND "trial_max_days" BETWEEN 1 AND 366);
ALTER TABLE "platform_settings" ADD CONSTRAINT "platform_settings_video_minutes_positive"
  CHECK ("video_studio_minutes" > 0 AND "video_monthly_minutes" > 0);
ALTER TABLE "video_assets" ADD CONSTRAINT "video_assets_amounts_positive"
  CHECK ("reserved_sec" > 0 AND "size_bytes" > 0 AND "duration_sec" >= 0);

-- A first review and the final marking at least. The maximum is `MAX_INCLUDED_REVIEWS`; only an approved version, which
-- is frozen, can have more.
ALTER TABLE "project_versions" ADD CONSTRAINT "project_versions_values_valid" CHECK (
  "number" > 0 AND "included_reviews" >= 2 AND ("included_reviews" <= 10 OR "approved_at" IS NOT NULL)
);
ALTER TABLE "project_runs" ADD CONSTRAINT "project_runs_extra_reviews_nonnegative" CHECK ("extra_reviews" >= 0);

-- Basis points are 0..10000.
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_commission_bps_range"
  CHECK ("commission_bps" IS NULL OR "commission_bps" BETWEEN 0 AND 10000);
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_bps_range"
  CHECK ("tax_rate_bps" BETWEEN 0 AND 10000
         AND ("commission_bps" IS NULL OR "commission_bps" BETWEEN 0 AND 10000));
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_progress_bps_range" CHECK ("progress_bps" BETWEEN 0 AND 10000);
ALTER TABLE "quizzes" ADD CONSTRAINT "quizzes_pass_bps_range" CHECK ("pass_bps" BETWEEN 0 AND 10000);
ALTER TABLE "rubric_criteria" ADD CONSTRAINT "rubric_criteria_weight_bps_range" CHECK ("weight_bps" BETWEEN 0 AND 10000);
ALTER TABLE "rubric_levels" ADD CONSTRAINT "rubric_levels_score_bps_range" CHECK ("score_bps" BETWEEN 0 AND 10000);
ALTER TABLE "rubric_scores" ADD CONSTRAINT "rubric_scores_score_bps_range" CHECK ("score_bps" BETWEEN 0 AND 10000);
ALTER TABLE "project_reviews" ADD CONSTRAINT "project_reviews_score_bps_range"
  CHECK ("overall_score_bps" IS NULL OR "overall_score_bps" BETWEEN 0 AND 10000);
ALTER TABLE "project_runs" ADD CONSTRAINT "project_runs_score_bps_range"
  CHECK ("final_score_bps" IS NULL OR "final_score_bps" BETWEEN 0 AND 10000);
ALTER TABLE "platform_settings" ADD CONSTRAINT "platform_settings_bps_range"
  CHECK ("gst_rate_bps" BETWEEN 0 AND 10000 AND "default_commission_bps" BETWEEN 0 AND 10000);
ALTER TABLE "subscription_plans" ADD CONSTRAINT "subscription_plans_bps_range"
  CHECK ("capstone_discount_bps" BETWEEN 0 AND 10000 AND "ala_carte_discount_bps" BETWEEN 0 AND 10000);

-- ─── 6. Full-text search ─────────────────────────────────────────────────────────────────────────

-- src/lib/catalog.ts searches with exactly this expression.
CREATE INDEX "products_fts_idx" ON "products" USING GIN (
  to_tsvector('english', coalesce("title", '') || ' ' || coalesce("summary", ''))
);

-- ─── 7. Double-entry ledger ──────────────────────────────────────────────────────────────────────

-- For a row that is final: used by the triggers below, here and in section 8.
CREATE FUNCTION reject_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION '% on % is not allowed: rows are append-only', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END $$;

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

-- ─── 8. Records that are final once written ──────────────────────────────────────────────────────

-- The text a person was shown and what they answered.
CREATE TRIGGER "notice_versions_immutable"
  BEFORE UPDATE OR DELETE ON "notice_versions"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER "consent_records_immutable"
  BEFORE UPDATE OR DELETE ON "consent_records"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

-- What an access grant is for never changes, a grant is never deleted, and a revoked one stays revoked.
CREATE TRIGGER "enrollment_grants_identity_immutable"
  BEFORE UPDATE OF "enrollment_id", "source", "order_item_id", "subscription_id", "license_id",
                   "program_enrollment_id", "granted_by_id", "starts_at" OR DELETE ON "enrollment_grants"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER "enrollment_grants_revoked_is_final"
  BEFORE UPDATE ON "enrollment_grants"
  FOR EACH ROW WHEN (OLD."revoked_at" IS NOT NULL) EXECUTE FUNCTION reject_mutation();

-- What a product is and who sells it never change: prices, orders and the books are about exactly that.
CREATE TRIGGER "products_identity_immutable"
  BEFORE UPDATE OF "id", "type", "organization_id" ON "products" FOR EACH ROW
  WHEN ((OLD."id", OLD."type", OLD."organization_id") IS DISTINCT FROM (NEW."id", NEW."type", NEW."organization_id"))
  EXECUTE FUNCTION reject_mutation();
-- A price stays with what it was made for: orders and the price history point at it.
CREATE TRIGGER "prices_target_immutable"
  BEFORE UPDATE OF "product_id", "product_type", "cohort_id" ON "prices" FOR EACH ROW
  WHEN ((OLD."product_id", OLD."product_type", OLD."cohort_id")
        IS DISTINCT FROM (NEW."product_id", NEW."product_type", NEW."cohort_id"))
  EXECUTE FUNCTION reject_mutation();

-- Neither an order nor an enrolment changes its person, nor a line its order. Section 9 compares the two people.
CREATE TRIGGER "orders_buyer_immutable"
  BEFORE UPDATE OF "user_id" ON "orders" FOR EACH ROW
  WHEN (OLD."user_id" IS DISTINCT FROM NEW."user_id") EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER "order_items_order_immutable"
  BEFORE UPDATE OF "order_id" ON "order_items" FOR EACH ROW
  WHEN (OLD."order_id" IS DISTINCT FROM NEW."order_id") EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER "enrollments_learner_immutable"
  BEFORE UPDATE OF "user_id" ON "enrollments" FOR EACH ROW
  WHEN (OLD."user_id" IS DISTINCT FROM NEW."user_id") EXECUTE FUNCTION reject_mutation();

-- What was sold stays as it was once the order is paid. Compared as a whole, so a column added later is frozen too unless
-- it is named here.
CREATE FUNCTION order_items_frozen_once_paid() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE may_change text[] := ARRAY['fulfillment_status', 'refundable_until', 'updated_at'];
BEGIN
  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) - may_change = to_jsonb(OLD) - may_change THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM "orders" o WHERE o."id" = OLD."order_id" AND o."paid_at" IS NOT NULL) THEN
    RAISE EXCEPTION '% on order_items is not allowed: the order is paid', TG_OP USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER "order_items_frozen_once_paid" BEFORE UPDATE OR DELETE ON "order_items"
  FOR EACH ROW EXECUTE FUNCTION order_items_frozen_once_paid();

-- An invoice may only gain its payment (when issued before it) and the date it was voided, each once.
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
CREATE TRIGGER "invoices_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "invoices"
  FOR EACH ROW EXECUTE FUNCTION invoices_guard();
CREATE TRIGGER "invoice_lines_immutable"
  BEFORE UPDATE OR DELETE ON "invoice_lines"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

-- An issued proforma is final. It may only be cancelled, once, and note when it was emailed.
CREATE FUNCTION proformas_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  allowed "proformas"%ROWTYPE;
BEGIN
  allowed := OLD;
  allowed."sent_at" := NEW."sent_at";
  allowed."reminded_at" := NEW."reminded_at";
  IF OLD."cancelled_at" IS NULL THEN allowed."cancelled_at" := NEW."cancelled_at"; END IF;
  IF NEW IS DISTINCT FROM allowed THEN
    RAISE EXCEPTION 'UPDATE on proformas is not allowed: issue a new version' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "proformas_guard"
  BEFORE UPDATE ON "proformas"
  FOR EACH ROW EXECUTE FUNCTION proformas_guard();
CREATE TRIGGER "proformas_no_delete"
  BEFORE DELETE ON "proformas"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

-- A final status never goes back, a settled dispute stays settled, its payment never changes, and no row is deleted.
CREATE TRIGGER "payment_disputes_final"
  BEFORE UPDATE ON "payment_disputes"
  FOR EACH ROW WHEN (
    (OLD."decided_at" IS NOT NULL AND NEW."status" IS DISTINCT FROM OLD."status") OR
    (OLD."settled_at" IS NOT NULL AND
      (NEW."settled_at", NEW."settled_minor") IS DISTINCT FROM (OLD."settled_at", OLD."settled_minor")) OR
    (OLD."payment_id" IS NOT NULL AND NEW."payment_id" IS DISTINCT FROM OLD."payment_id")
  ) EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER "payment_disputes_no_delete"
  BEFORE DELETE ON "payment_disputes"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

-- What the provider reported is final once recorded.
CREATE TRIGGER "external_refunds_immutable"
  BEFORE UPDATE OR DELETE ON "external_refunds"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

-- A payout line is final. Only letting go of its entry is allowed, once.
CREATE TRIGGER "payout_items_only_released" BEFORE UPDATE ON "payout_items" FOR EACH ROW
  WHEN (OLD."released_at" IS NOT NULL OR NEW."released_at" IS NULL
        OR (OLD."id", OLD."payout_id", OLD."ledger_entry_id", OLD."account_id", OLD."amount_minor", OLD."created_at")
           IS DISTINCT FROM
           (NEW."id", NEW."payout_id", NEW."ledger_entry_id", NEW."account_id", NEW."amount_minor", NEW."created_at"))
  EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER "payout_items_not_deleted" BEFORE DELETE ON "payout_items"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
-- A paid payout is in the ledger, and the entries of a failed or cancelled one may be in another by now.
CREATE TRIGGER "payouts_final" BEFORE UPDATE ON "payouts" FOR EACH ROW
  WHEN (OLD."status" IN ('PAID', 'FAILED', 'CANCELLED')) EXECUTE FUNCTION reject_mutation();

-- An approved project version is final (ADR 0027), and a run keeps the version it started with.
CREATE TRIGGER "project_versions_frozen"
  BEFORE UPDATE OR DELETE ON "project_versions"
  FOR EACH ROW WHEN (OLD."approved_at" IS NOT NULL) EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER "project_runs_version_immutable"
  BEFORE UPDATE OF "project_version_id" ON "project_runs"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

-- The steps and the guide of an approved version are final too. The share lock makes a change wait for an approval in
-- progress, and an approval for a change.
CREATE FUNCTION require_open_project_version(version_id uuid) RETURNS void
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE approved timestamptz;
BEGIN
  SELECT p."approved_at" INTO approved FROM "project_versions" p WHERE p."id" = version_id FOR SHARE;
  IF approved IS NOT NULL THEN
    RAISE EXCEPTION 'project version % is approved, so its steps are final', version_id USING ERRCODE = 'restrict_violation';
  END IF;
END $$;
CREATE FUNCTION project_steps_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN PERFORM require_open_project_version(OLD."project_version_id"); END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  PERFORM require_open_project_version(NEW."project_version_id");
  RETURN NEW;
END $$;
CREATE TRIGGER "project_steps_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "project_steps"
  FOR EACH ROW EXECUTE FUNCTION project_steps_guard();

CREATE FUNCTION require_open_rubric(guide_id uuid) RETURNS void
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE v record;
BEGIN
  FOR v IN SELECT p."approved_at" FROM "project_versions" p WHERE p."rubric_id" = guide_id ORDER BY p."id" FOR SHARE LOOP
    IF v."approved_at" IS NOT NULL THEN
      RAISE EXCEPTION 'rubric % is the guide of an approved project version, so it is final', guide_id
        USING ERRCODE = 'restrict_violation';
    END IF;
  END LOOP;
END $$;
CREATE FUNCTION rubrics_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM require_open_rubric(OLD."id");
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE FUNCTION rubric_criteria_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN PERFORM require_open_rubric(OLD."rubric_id"); END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  PERFORM require_open_rubric(NEW."rubric_id");
  RETURN NEW;
END $$;
CREATE FUNCTION rubric_levels_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    PERFORM require_open_rubric(c."rubric_id") FROM "rubric_criteria" c WHERE c."id" = OLD."criterion_id";
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  PERFORM require_open_rubric(c."rubric_id") FROM "rubric_criteria" c WHERE c."id" = NEW."criterion_id";
  RETURN NEW;
END $$;
CREATE TRIGGER "rubrics_guard" BEFORE UPDATE OR DELETE ON "rubrics"
  FOR EACH ROW EXECUTE FUNCTION rubrics_guard();
CREATE TRIGGER "rubric_criteria_guard" BEFORE INSERT OR UPDATE OR DELETE ON "rubric_criteria"
  FOR EACH ROW EXECUTE FUNCTION rubric_criteria_guard();
CREATE TRIGGER "rubric_levels_guard" BEFORE INSERT OR UPDATE OR DELETE ON "rubric_levels"
  FOR EACH ROW EXECUTE FUNCTION rubric_levels_guard();

-- A completed review is final. An appeal or a second mark points at a completed review; a second mark is someone
-- else's; the reviewer is the mentor of the assignment; a defense was held in a DEFENSE session. A marking whose appeal
-- was accepted is replaced by someone else's, about exactly the same hand-ins. Another review that staff allow without
-- an appeal can be the same mentor's.
CREATE FUNCTION project_reviews_guard() RETURNS trigger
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
  RETURN NEW;
END $$;
CREATE TRIGGER "project_reviews_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "project_reviews"
  FOR EACH ROW EXECUTE FUNCTION project_reviews_guard();

-- Scores, and which hand-ins a review looked at, are written before their review completes. The share lock makes a
-- concurrent completion wait.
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
CREATE FUNCTION reviewed_submissions_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'UPDATE on reviewed_submissions is not allowed' USING ERRCODE = 'restrict_violation';
  END IF;
  IF EXISTS (
    SELECT 1 FROM (
      SELECT r."status" FROM "project_reviews" r
       WHERE r."id" = CASE WHEN TG_OP = 'INSERT' THEN NEW."project_review_id" ELSE OLD."project_review_id" END
         FOR SHARE
    ) locked WHERE locked."status" = 'COMPLETED'
  ) THEN
    RAISE EXCEPTION '% on the hand-ins of a completed review is not allowed', TG_OP USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER "reviewed_submissions_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "reviewed_submissions"
  FOR EACH ROW EXECUTE FUNCTION reviewed_submissions_guard();

-- Only a final marking that ended in FAIL can be appealed. A decision never changes, and no appeal is deleted.
-- The student's own words can still be blanked for an erasure request.
CREATE FUNCTION verdict_appeals_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'DELETE on verdict_appeals is not allowed' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW."project_review_id" <> OLD."project_review_id" OR (OLD."status" <> 'OPEN' AND
       (NEW."status", NEW."decided_at", NEW."decided_by_id", NEW."decision_note") IS DISTINCT FROM
       (OLD."status", OLD."decided_at", OLD."decided_by_id", OLD."decision_note"))) THEN
    RAISE EXCEPTION 'a decided appeal is final' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'INSERT' AND NOT EXISTS (
    SELECT 1 FROM "project_reviews" r WHERE r."id" = NEW."project_review_id"
       AND r."kind" = 'MENTOR_FINAL' AND r."status" = 'COMPLETED' AND r."decision" = 'FAIL'
  ) THEN
    RAISE EXCEPTION 'only a failed final marking can be appealed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "verdict_appeals_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "verdict_appeals"
  FOR EACH ROW EXECUTE FUNCTION verdict_appeals_guard();

-- Row triggers do not see TRUNCATE, which would empty a table that rejects DELETE. A guarded table that is not here can
-- only be truncated together with one that is.
DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'ledger_transactions', 'ledger_entries', 'ledger_accounts', 'audit_logs', 'audit_log_changes',
    'invoices', 'invoice_lines', 'proformas', 'payment_disputes', 'external_refunds', 'payout_items',
    'notice_versions', 'consent_records', 'enrollment_grants', 'project_versions', 'rubric_levels',
    'project_reviews', 'rubric_scores', 'reviewed_submissions', 'verdict_appeals'
  ] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation()',
      table_name || '_no_truncate', table_name);
  END LOOP;
END $$;

-- ─── 9. Rules across rows ────────────────────────────────────────────────────────────────────────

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

-- When the transaction ends, a prepared or paid payout is exactly the sum of its live lines, a failed or cancelled one has
-- none, and each line is its entry's amount: minus for a debit, which takes back.
CREATE FUNCTION payout_adds_up() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  target uuid;
  payout record;
  live record;
BEGIN
  IF TG_TABLE_NAME = 'payout_items' THEN
    target := NEW."payout_id";
    IF NOT EXISTS (
      SELECT 1 FROM "ledger_entries" e WHERE e."id" = NEW."ledger_entry_id"
         AND NEW."amount_minor" = CASE e."direction" WHEN 'CREDIT' THEN e."amount_minor" ELSE -e."amount_minor" END
    ) THEN
      RAISE EXCEPTION 'payout line % is not the amount of its ledger entry', NEW."id" USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    target := NEW."id";
  END IF;
  SELECT p."status", p."amount_minor" INTO payout FROM "payouts" p WHERE p."id" = target;
  SELECT count(*) AS "lines", coalesce(sum(i."amount_minor"), 0) AS "total" INTO live
    FROM "payout_items" i WHERE i."payout_id" = target AND i."released_at" IS NULL;
  IF payout."status" IN ('FAILED', 'CANCELLED') THEN
    IF live."lines" > 0 THEN
      RAISE EXCEPTION 'payout % is over but still holds % lines', target, live."lines" USING ERRCODE = 'check_violation';
    END IF;
  ELSIF live."total" <> payout."amount_minor" THEN
    RAISE EXCEPTION 'payout % is % but its lines add up to %', target, payout."amount_minor", live."total"
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "payouts_add_up" AFTER INSERT OR UPDATE ON "payouts"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION payout_adds_up();
CREATE CONSTRAINT TRIGGER "payout_items_add_up" AFTER INSERT OR UPDATE ON "payout_items"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION payout_adds_up();

-- Every product has its course, project or plan by the time the transaction ends. The keys above allow no second one.
CREATE FUNCTION product_has_its_row() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE product_id uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD."id" ELSE NEW."id" END;
BEGIN
  IF EXISTS (
    SELECT 1 FROM "products" p WHERE p."id" = product_id
       AND NOT EXISTS (SELECT 1 FROM "courses" c WHERE c."id" = p."id")
       AND NOT EXISTS (SELECT 1 FROM "projects" j WHERE j."id" = p."id")
       AND NOT EXISTS (SELECT 1 FROM "subscription_plans" s WHERE s."id" = p."id")
  ) THEN
    RAISE EXCEPTION 'product % has no course, project or plan', product_id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "products_have_their_row" AFTER INSERT ON "products"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION product_has_its_row();
CREATE CONSTRAINT TRIGGER "courses_leave_no_product" AFTER DELETE ON "courses"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION product_has_its_row();
CREATE CONSTRAINT TRIGGER "projects_leave_no_product" AFTER DELETE ON "projects"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION product_has_its_row();
CREATE CONSTRAINT TRIGGER "subscription_plans_leave_no_product" AFTER DELETE ON "subscription_plans"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION product_has_its_row();

-- A line for a seat was priced as that seat, and a line for the course as the course. The key above can't say "or null".
CREATE FUNCTION order_item_price_matches_cohort() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "prices" p WHERE p."id" = NEW."price_id" AND p."cohort_id" IS DISTINCT FROM NEW."cohort_id"
  ) THEN
    RAISE EXCEPTION 'price % is for another cohort, or for the course itself', NEW."price_id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "order_items_price_matches_cohort" BEFORE INSERT OR UPDATE OF "price_id", "cohort_id" ON "order_items"
  FOR EACH ROW EXECUTE FUNCTION order_item_price_matches_cohort();

-- What an order line opened belongs to the person of that order: there are no gifts. The line has no person of its own, so
-- this is a trigger and not a foreign key. A missing row is left to the foreign keys.
CREATE FUNCTION order_line_belongs_to_learner() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  buyer uuid;
  learner uuid;
BEGIN
  IF NEW."order_item_id" IS NULL THEN RETURN NEW; END IF;
  SELECT o."user_id" INTO buyer
    FROM "order_items" i JOIN "orders" o ON o."id" = i."order_id" WHERE i."id" = NEW."order_item_id";
  IF TG_TABLE_NAME = 'project_runs' THEN
    learner := NEW."user_id";
  ELSE
    SELECT e."user_id" INTO learner FROM "enrollments" e WHERE e."id" = NEW."enrollment_id";
  END IF;
  IF buyer <> learner THEN
    RAISE EXCEPTION 'order item % was bought by someone else', NEW."order_item_id" USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "enrollment_grants_order_line_of_learner"
  BEFORE INSERT OR UPDATE OF "order_item_id", "enrollment_id" ON "enrollment_grants"
  FOR EACH ROW EXECUTE FUNCTION order_line_belongs_to_learner();
CREATE TRIGGER "project_runs_order_line_of_learner"
  BEFORE INSERT OR UPDATE OF "order_item_id", "user_id" ON "project_runs"
  FOR EACH ROW EXECUTE FUNCTION order_line_belongs_to_learner();

-- Nothing is sold or started from a version that staff have not approved. The argument is the column to check.
CREATE FUNCTION project_version_must_be_approved() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE version_id uuid := (to_jsonb(NEW) ->> TG_ARGV[0])::uuid;
BEGIN
  IF version_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "project_versions" v WHERE v."id" = version_id AND v."approved_at" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'project version % is not approved', version_id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "products_version_approved" BEFORE INSERT OR UPDATE OF "published_version_id" ON "products"
  FOR EACH ROW EXECUTE FUNCTION project_version_must_be_approved('published_version_id');
CREATE TRIGGER "order_items_version_approved" BEFORE INSERT OR UPDATE OF "project_version_id" ON "order_items"
  FOR EACH ROW EXECUTE FUNCTION project_version_must_be_approved('project_version_id');
CREATE TRIGGER "project_runs_version_approved" BEFORE INSERT ON "project_runs"
  FOR EACH ROW EXECUTE FUNCTION project_version_must_be_approved('project_version_id');

-- Nobody reviews their own work: the mentor of a run is not its student. Neither a run nor a mentor profile changes its
-- person, so checking the assignment is enough.
CREATE FUNCTION mentor_assignments_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "project_runs" r JOIN "mentor_profiles" m ON m."user_id" = r."user_id"
     WHERE r."id" = NEW."project_run_id" AND m."id" = NEW."mentor_profile_id"
  ) THEN
    RAISE EXCEPTION 'a mentor cannot review their own project' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "mentor_assignments_guard"
  BEFORE INSERT OR UPDATE OF "project_run_id", "mentor_profile_id" ON "mentor_assignments"
  FOR EACH ROW EXECUTE FUNCTION mentor_assignments_guard();

-- ─── 10. Rubrics and certificate templates stay inside one organization ──────────────────────────

-- A project version or assignment uses the platform's rubrics (no organization) or its own organization's. A composite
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
CREATE TRIGGER "project_versions_rubric_owner"
  BEFORE INSERT OR UPDATE OF "rubric_id", "organization_id" ON "project_versions"
  FOR EACH ROW EXECUTE FUNCTION rubric_owner_allowed();
CREATE TRIGGER "course_assignments_rubric_owner"
  BEFORE INSERT OR UPDATE OF "rubric_id", "organization_id" ON "course_assignments"
  FOR EACH ROW EXECUTE FUNCTION rubric_owner_allowed();
CREATE TRIGGER "rubrics_owner_immutable"
  BEFORE UPDATE OF "organization_id" ON "rubrics"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

-- The same for the certificate templates of a course, project or program.
CREATE FUNCTION certificate_template_owner_allowed() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW."certificate_template_id" IS NOT NULL AND EXISTS (
    SELECT 1 FROM "certificate_templates" t WHERE t."id" = NEW."certificate_template_id"
       AND t."organization_id" IS NOT NULL AND t."organization_id" <> NEW."organization_id"
  ) THEN
    RAISE EXCEPTION 'certificate template % belongs to another organization', NEW."certificate_template_id"
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "courses_certificate_template_owner"
  BEFORE INSERT OR UPDATE OF "certificate_template_id", "organization_id" ON "courses"
  FOR EACH ROW EXECUTE FUNCTION certificate_template_owner_allowed();
CREATE TRIGGER "projects_certificate_template_owner"
  BEFORE INSERT OR UPDATE OF "certificate_template_id", "organization_id" ON "projects"
  FOR EACH ROW EXECUTE FUNCTION certificate_template_owner_allowed();
CREATE TRIGGER "programs_certificate_template_owner"
  BEFORE INSERT OR UPDATE OF "certificate_template_id", "organization_id" ON "programs"
  FOR EACH ROW EXECUTE FUNCTION certificate_template_owner_allowed();
CREATE TRIGGER "certificate_templates_owner_immutable"
  BEFORE UPDATE OF "organization_id" ON "certificate_templates"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

-- ─── 11. The two sides of an organization ────────────────────────────────────────────────────────

-- A row that is inserted without either side (demo data, SQL by hand) gets them from its type and status: a studio sells,
-- a company or college buys.
CREATE FUNCTION organizations_fill_sides() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE side "OrgSideStatus";
BEGIN
  side := CASE NEW."status" WHEN 'APPROVED' THEN 'APPROVED'
                            WHEN 'SUSPENDED' THEN 'SUSPENDED'
                            WHEN 'CLOSED' THEN 'SUSPENDED'
                            ELSE 'PENDING' END;
  IF NEW."type" = 'STUDIO' THEN NEW."sell_status" := side; ELSE NEW."buy_status" := side; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "organizations_fill_sides"
  BEFORE INSERT ON "organizations" FOR EACH ROW
  WHEN (NEW."sell_status" = 'NONE' AND NEW."buy_status" = 'NONE')
  EXECUTE FUNCTION organizations_fill_sides();

-- ─── 12. Price history ───────────────────────────────────────────────────────────────────────────

-- What each price was and whether it was on sale, from each change on. Triggers, so that the app, the seed and SQL by
-- hand are all recorded. "On sale" is `isPurchasable` in src/lib/commerce/pricing.ts, with self-paced access for a course
-- and an open cohort for a seat. A row is written only when something differs from the last one. One save can write two
-- tables (a course's visibility and its self-paced switch), so the history is written when the transaction ends: it then
-- sees both, and there is one row for the save instead of one for a state that nobody could ever see.
CREATE FUNCTION record_price_periods(changed uuid[]) RETURNS void
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  -- A publication and a new price at the same moment wait for each other here, so the later one sees both.
  PERFORM 1 FROM "prices" WHERE "id" = ANY (changed) ORDER BY "id" FOR NO KEY UPDATE;
  INSERT INTO "price_periods" ("id", "price_id", "amount_minor", "on_sale", "reduced", "started_at")
  SELECT gen_random_uuid(), p."id", p."amount_minor", p."on_sale", p."reduced",
         -- Two changes within a millisecond keep their order.
         greatest(date_trunc('milliseconds', clock_timestamp()), last."started_at" + interval '1 millisecond')
    FROM (
      SELECT pr."id", pr."amount_minor",
             coalesce(pr."compare_at_minor" > pr."amount_minor", false) AS "reduced",
             pr."active" AND (pr."product_type" = 'PLAN' OR (
               pd."status" = 'PUBLISHED' AND pd."visibility" <> 'PRIVATE'
               AND o."status" = 'APPROVED' AND o."sell_status" = 'APPROVED'
               AND CASE WHEN pr."cohort_id" IS NOT NULL THEN ch."status" = 'OPEN'
                        ELSE coalesce(c."self_paced_enabled", true) END
             )) AS "on_sale"
        FROM "prices" pr
        JOIN "products" pd ON pd."id" = pr."product_id"
        LEFT JOIN "organizations" o ON o."id" = pd."organization_id"
        LEFT JOIN "courses" c ON c."id" = pr."product_id"
        LEFT JOIN "cohorts" ch ON ch."id" = pr."cohort_id"
       WHERE pr."id" = ANY (changed)
    ) p
    LEFT JOIN LATERAL (
      SELECT * FROM "price_periods" pp WHERE pp."price_id" = p."id" ORDER BY pp."started_at" DESC LIMIT 1
    ) last ON true
   WHERE (p."amount_minor", p."on_sale", p."reduced")
         IS DISTINCT FROM (last."amount_minor", last."on_sale", last."reduced");
END $$;

CREATE FUNCTION price_periods_on_price() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM record_price_periods(ARRAY[NEW."id"]);
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "prices_record_period"
  AFTER INSERT OR UPDATE ON "prices" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  EXECUTE FUNCTION price_periods_on_price();

-- For the tables that decide whether something is on sale. NEW."id" is the product, course, cohort or organization.
CREATE FUNCTION price_periods_on_item() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM record_price_periods(ARRAY(
    SELECT pr."id" FROM "prices" pr
     WHERE CASE TG_TABLE_NAME
             WHEN 'cohorts' THEN pr."cohort_id" = NEW."id"
             WHEN 'organizations' THEN pr."product_id" IN
               (SELECT pd."id" FROM "products" pd WHERE pd."organization_id" = NEW."id")
             ELSE pr."product_id" = NEW."id"
           END));
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "products_record_price_periods"
  AFTER UPDATE OF "status", "visibility" ON "products" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN ((OLD."status", OLD."visibility") IS DISTINCT FROM (NEW."status", NEW."visibility"))
  EXECUTE FUNCTION price_periods_on_item();
CREATE CONSTRAINT TRIGGER "courses_record_price_periods"
  AFTER UPDATE OF "self_paced_enabled" ON "courses" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (OLD."self_paced_enabled" IS DISTINCT FROM NEW."self_paced_enabled")
  EXECUTE FUNCTION price_periods_on_item();
CREATE CONSTRAINT TRIGGER "cohorts_record_price_periods"
  AFTER UPDATE OF "status" ON "cohorts" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (OLD."status" IS DISTINCT FROM NEW."status")
  EXECUTE FUNCTION price_periods_on_item();
CREATE CONSTRAINT TRIGGER "organizations_record_price_periods"
  AFTER UPDATE OF "status", "sell_status" ON "organizations" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN ((OLD."status", OLD."sell_status") IS DISTINCT FROM (NEW."status", NEW."sell_status"))
  EXECUTE FUNCTION price_periods_on_item();

-- ─── 13. Reference rows ──────────────────────────────────────────────────────────────────────────

-- Off until the owner has approved the wording students see (ADR 0032). Switched on at /admin/flags.
INSERT INTO "feature_flags" ("id", "key", "description", "enabled", "updated_at")
VALUES (gen_random_uuid(), 'class-recordings', 'Teachers can add a recording to a class of a cohort. Turn on only after the wording is approved.', false, now());

-- ─── 14. Close Supabase's Data API over this schema ──────────────────────────────────────────────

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
