-- Requests of people about their own data (issue #51, ADR 0038): a copy, a correction or an erasure, each with a deadline.
-- Only adds: a table, and its switch at /admin/flags.

-- CreateEnum
CREATE TYPE "PrivacyRequestKind" AS ENUM ('EXPORT', 'CORRECT', 'ERASE');

-- CreateEnum
CREATE TYPE "PrivacyRequestStatus" AS ENUM ('WAITING_PERIOD', 'OPEN', 'BLOCKED', 'DONE', 'WITHDRAWN', 'REFUSED');

-- CreateEnum
CREATE TYPE "PrivacyBlocker" AS ENUM ('OPEN_PAYMENT', 'OPEN_REFUND', 'OPEN_DISPUTE', 'OPEN_COMPLAINT', 'RUNNING_PROJECT', 'MENTOR_WORK', 'MENTOR_FEES', 'ONLY_OWNER', 'STAFF_ACCOUNT');

-- CreateTable
CREATE TABLE "privacy_requests" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" "PrivacyRequestKind" NOT NULL,
    "status" "PrivacyRequestStatus" NOT NULL DEFAULT 'OPEN',
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "starts_at" TIMESTAMPTZ(3),
    "blocked_by" "PrivacyBlocker"[],
    "remove_certificates" BOOLEAN NOT NULL DEFAULT false,
    "keep_reviews" BOOLEAN NOT NULL DEFAULT false,
    "erased_at" TIMESTAMPTZ(3),
    "outcome_note" TEXT,
    "complaint_id" UUID,
    "handled_by_id" UUID,
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "privacy_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "privacy_requests_status_due_at_idx" ON "privacy_requests"("status", "due_at");

-- CreateIndex
CREATE INDEX "privacy_requests_user_id_idx" ON "privacy_requests"("user_id");

-- CreateIndex
CREATE INDEX "privacy_requests_complaint_id_idx" ON "privacy_requests"("complaint_id");

-- CreateIndex
CREATE INDEX "privacy_requests_handled_by_id_idx" ON "privacy_requests"("handled_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "privacy_requests_one_open_key" ON "privacy_requests"("user_id", "kind") WHERE (status = 'WAITING_PERIOD' OR status = 'OPEN' OR status = 'BLOCKED');

-- AddForeignKey
ALTER TABLE "privacy_requests" ADD CONSTRAINT "privacy_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privacy_requests" ADD CONSTRAINT "privacy_requests_complaint_id_fkey" FOREIGN KEY ("complaint_id") REFERENCES "complaints"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privacy_requests" ADD CONSTRAINT "privacy_requests_handled_by_id_fkey" FOREIGN KEY ("handled_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ═════════════════════════════════════════════════════════════════════════════
-- Hand-written invariants
-- ═════════════════════════════════════════════════════════════════════════════

-- Only an erasure waits, can be held up, takes certificates along, keeps reviews or empties the database, and it always says when it may start.
ALTER TABLE "privacy_requests" ADD CONSTRAINT "privacy_requests_fields_match_kind" CHECK (
  ("kind" = 'ERASE') = ("starts_at" IS NOT NULL) AND
  ("kind" = 'ERASE' OR ("status" NOT IN ('WAITING_PERIOD', 'BLOCKED') AND "erased_at" IS NULL AND NOT "remove_certificates" AND NOT "keep_reviews"))
);
ALTER TABLE "privacy_requests" ADD CONSTRAINT "privacy_requests_blocked_says_why"
  CHECK (("status" = 'BLOCKED') = (coalesce(cardinality("blocked_by"), 0) > 0));
-- A finished request has its date. A done or refused one says what was done or why not, and an erasure is done only when it was.
ALTER TABLE "privacy_requests" ADD CONSTRAINT "privacy_requests_completion_matches_status" CHECK (
  ("status" IN ('DONE', 'WITHDRAWN', 'REFUSED')) = ("completed_at" IS NOT NULL) AND
  ("status" NOT IN ('DONE', 'REFUSED') OR ("outcome_note" IS NOT NULL AND btrim("outcome_note") <> '')) AND
  ("erased_at" IS NULL OR "status" IN ('OPEN', 'DONE')) AND
  ("kind" <> 'ERASE' OR "status" <> 'DONE' OR "erased_at" IS NOT NULL)
);

-- Closed to the Supabase Data API, like every table.
ALTER TABLE "privacy_requests" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON TABLE "privacy_requests" FROM %I', role_name);
    END IF;
  END LOOP;
END $$;

-- The switch for the two forms on the account page, off until the owner has approved their words (src/lib/privacy/words.ts).
INSERT INTO "feature_flags" ("id", "key", "description", "enabled", "updated_at")
VALUES (gen_random_uuid(), 'privacy-requests', 'People download their data and have their account erased on the account page', false, now())
ON CONFLICT ("key") DO NOTHING;
