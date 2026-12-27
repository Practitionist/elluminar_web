-- "Notify me" (issue #134, part 2): who waits for a course, a full cohort or a project, and an outbox email that goes to such
-- an entry. Only adds; the rule about the recipient of an outbox email is widened from two possible ones to three.

-- AlterTable
ALTER TABLE "outbox_emails" ADD COLUMN     "interest_id" UUID;

-- CreateTable
CREATE TABLE "product_interests" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "cohort_id" UUID,
    "user_id" UUID,
    "email" TEXT,
    "waiter_key" UUID NOT NULL,
    "confirmed_at" TIMESTAMPTZ(3),
    "stopped_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_interests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "product_interests_product_id_confirmed_at_idx" ON "product_interests"("product_id", "confirmed_at");

-- CreateIndex
CREATE INDEX "product_interests_cohort_id_idx" ON "product_interests"("cohort_id");

-- CreateIndex
CREATE INDEX "product_interests_waiter_key_idx" ON "product_interests"("waiter_key");

-- CreateIndex
CREATE INDEX "product_interests_created_at_idx" ON "product_interests"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "product_interests_one_per_user_key" ON "product_interests"("user_id", "product_id", "cohort_id") WHERE (user_id IS NOT NULL);

-- CreateIndex
CREATE UNIQUE INDEX "product_interests_one_per_email_key" ON "product_interests"("email", "product_id", "cohort_id") WHERE (email IS NOT NULL);

-- CreateIndex
CREATE INDEX "outbox_emails_interest_id_idx" ON "outbox_emails"("interest_id");

-- CreateIndex
CREATE UNIQUE INDEX "outbox_emails_one_per_interest_key" ON "outbox_emails"("kind", "about_id", "about_at") WHERE (interest_id IS NOT NULL);

-- AddForeignKey
ALTER TABLE "product_interests" ADD CONSTRAINT "product_interests_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_interests" ADD CONSTRAINT "product_interests_product_id_cohort_id_fkey" FOREIGN KEY ("product_id", "cohort_id") REFERENCES "cohorts"("course_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_interests" ADD CONSTRAINT "product_interests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outbox_emails" ADD CONSTRAINT "outbox_emails_interest_id_fkey" FOREIGN KEY ("interest_id") REFERENCES "product_interests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ═════════════════════════════════════════════════════════════════════════════
-- Hand-written invariants
-- ═════════════════════════════════════════════════════════════════════════════

-- One entry per person or address and item, with "no cohort" counted as a value.
DROP INDEX "product_interests_one_per_user_key";
CREATE UNIQUE INDEX "product_interests_one_per_user_key"
  ON "product_interests" ("user_id", "product_id", "cohort_id") NULLS NOT DISTINCT WHERE (user_id IS NOT NULL);
DROP INDEX "product_interests_one_per_email_key";
CREATE UNIQUE INDEX "product_interests_one_per_email_key"
  ON "product_interests" ("email", "product_id", "cohort_id") NULLS NOT DISTINCT WHERE (email IS NOT NULL);

ALTER TABLE "product_interests" ADD CONSTRAINT "product_interests_exactly_one_person" CHECK (
  num_nonnulls("user_id", "email") = 1
);
ALTER TABLE "product_interests" ADD CONSTRAINT "product_interests_email_lower_case" CHECK ("email" = lower("email"));
-- An account's address is proven, so nobody is asked to confirm it, and its key is its id.
ALTER TABLE "product_interests" ADD CONSTRAINT "product_interests_account_is_known" CHECK (
  "user_id" IS NULL OR ("confirmed_at" IS NOT NULL AND "waiter_key" = "user_id")
);

ALTER TABLE "outbox_emails" DROP CONSTRAINT "outbox_emails_exactly_one_recipient";
ALTER TABLE "outbox_emails" ADD CONSTRAINT "outbox_emails_exactly_one_recipient"
  CHECK (num_nonnulls("user_id", "invitation_id", "interest_id") = 1);

-- Closed to the Supabase Data API, like every table.
ALTER TABLE "product_interests" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON TABLE "product_interests" FROM %I', role_name);
    END IF;
  END LOOP;
END $$;
