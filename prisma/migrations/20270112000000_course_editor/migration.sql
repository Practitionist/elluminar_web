-- The course editor (issue #48): what the picture of a course or a project shows, in words; a changed picture on the
-- staff list; and why a student's access to a free course ended. Only adds.

-- AlterEnum
ALTER TYPE "EnrollmentGrantEndReason" ADD VALUE 'LEFT';

-- AlterEnum
ALTER TYPE "ContentChangeKind" ADD VALUE 'PICTURE';

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "thumbnail_alt" TEXT;

-- ═════════════════════════════════════════════════════════════════════════════
-- Hand-written invariants
-- ═════════════════════════════════════════════════════════════════════════════

-- A picture always says what it shows. No code wrote a picture before this migration.
ALTER TABLE "products" ADD CONSTRAINT "products_picture_has_alt" CHECK (
  ("thumbnail_asset_id" IS NULL) = ("thumbnail_alt" IS NULL) AND
  ("thumbnail_alt" IS NULL OR btrim("thumbnail_alt") <> '')
);
