-- A cohort can be cancelled, with a reason that the people in it read, and moving its start is kept (issue #165). Only adds.

-- AlterTable
ALTER TABLE "cohorts" ADD COLUMN     "cancel_reason" TEXT,
ADD COLUMN     "cancelled_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "cohort_moves" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "cohort_id" UUID NOT NULL,
    "from_starts_at" TIMESTAMPTZ(3) NOT NULL,
    "to_starts_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cohort_moves_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cohort_moves_organization_id_cohort_id_created_at_idx" ON "cohort_moves"("organization_id", "cohort_id", "created_at");

-- AddForeignKey
ALTER TABLE "cohort_moves" ADD CONSTRAINT "cohort_moves_organization_id_cohort_id_fkey" FOREIGN KEY ("organization_id", "cohort_id") REFERENCES "cohorts"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ═════════════════════════════════════════════════════════════════════════════
-- Hand-written invariants
-- ═════════════════════════════════════════════════════════════════════════════

-- When and why are set together and only on a cancelled cohort, which so can't be opened again. A cohort that was
-- cancelled before this migration has neither.
ALTER TABLE "cohorts" ADD CONSTRAINT "cohorts_cancelled_complete" CHECK (
  num_nonnulls("cancelled_at", "cancel_reason") IN (0, 2) AND
  ("cancelled_at" IS NULL OR "status" = 'CANCELLED') AND
  ("cancel_reason" IS NULL OR char_length("cancel_reason") BETWEEN 10 AND 500)
);
ALTER TABLE "cohort_moves" ADD CONSTRAINT "cohort_moves_to_another_time" CHECK ("from_starts_at" <> "to_starts_at");

-- Closed to the Supabase Data API, like every table.
ALTER TABLE "cohort_moves" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON TABLE "cohort_moves" FROM %I', role_name);
    END IF;
  END LOOP;
END $$;
