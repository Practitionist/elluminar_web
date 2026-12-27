-- What staff decide about a mentor (issue #165, G12): a refused application is a state of its own, apart from a suspended
-- mentor, and the mentor reads why. Only adds.

-- AlterEnum
ALTER TYPE "MentorStatus" ADD VALUE 'REFUSED';

-- AlterTable
ALTER TABLE "mentor_profiles" ADD COLUMN     "decision_reason" TEXT;

-- ═════════════════════════════════════════════════════════════════════════════
-- Hand-written invariants
-- ═════════════════════════════════════════════════════════════════════════════

-- Nobody is refused without a reason. Compared as text, because the new value can't be used in the transaction that adds it.
ALTER TABLE "mentor_profiles" ADD CONSTRAINT "mentor_profiles_refusal_says_why"
  CHECK ("status"::text <> 'REFUSED' OR ("decision_reason" IS NOT NULL AND btrim("decision_reason") <> ''));
