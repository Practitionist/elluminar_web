-- Why a refund was refused, and what staff decided about an organization, in words for the people it is about (issue #165).

-- CreateEnum
CREATE TYPE "OrganizationSide" AS ENUM ('SELL', 'BUY');

-- CreateEnum
CREATE TYPE "OrganizationDecisionKind" AS ENUM ('APPROVED', 'REFUSED', 'SWITCHED_OFF');

-- AlterTable
ALTER TABLE "refunds" ADD COLUMN     "refusal_reason" TEXT;

-- CreateTable
CREATE TABLE "organization_decisions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "side" "OrganizationSide" NOT NULL,
    "kind" "OrganizationDecisionKind" NOT NULL,
    "reason" TEXT,
    "decided_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organization_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "organization_decisions_organization_id_created_at_idx" ON "organization_decisions"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "organization_decisions_decided_by_id_idx" ON "organization_decisions"("decided_by_id");

-- AddForeignKey
ALTER TABLE "organization_decisions" ADD CONSTRAINT "organization_decisions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_decisions" ADD CONSTRAINT "organization_decisions_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Hand-written invariants

-- Nobody is refused or switched off without being told why.
ALTER TABLE "organization_decisions" ADD CONSTRAINT "organization_decisions_say_why" CHECK (
  "kind" = 'APPROVED' OR ("reason" IS NOT NULL AND btrim("reason") <> '')
);
-- Only a refused refund has a reason for its refusal.
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_only_a_refusal_has_a_reason" CHECK (
  "refusal_reason" IS NULL OR ("status" = 'REJECTED' AND btrim("refusal_reason") <> '')
);

-- Closed to the Supabase Data API, like every table.
ALTER TABLE "organization_decisions" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON TABLE "organization_decisions" FROM %I', role_name);
    END IF;
  END LOOP;
END $$;
