-- Names only: the roles say whose people they are, and homework is a CourseAssignment. Every statement renames
-- something, so no row, default, index or rule is rebuilt and nobody's rights change. Keys, indexes and triggers
-- follow a renamed table or value by themselves. The body of a plpgsql function does not: all 26 were read, and
-- none of them names a role or the renamed table. Audit rows hold text and keep the old words.
-- `prisma migrate diff` cannot see a rename: the names Prisma derives were taken from its output before and after.

-- The roles
ALTER TYPE "PlatformRole" RENAME VALUE 'SUPPORT' TO 'STAFF';
ALTER TYPE "MemberRole" RENAME TO "OrganizationRole";
ALTER TYPE "OrganizationRole" RENAME VALUE 'OWNER' TO 'ORG_OWNER';
ALTER TYPE "OrganizationRole" RENAME VALUE 'ADMIN' TO 'ORG_ADMIN';
ALTER TYPE "OrganizationRole" RENAME VALUE 'INSTRUCTOR' TO 'ORG_INSTRUCTOR';
ALTER TYPE "OrganizationRole" RENAME VALUE 'MEMBER' TO 'ORG_STUDENT';

-- Homework
ALTER TABLE "assignments" RENAME TO "course_assignments";
ALTER TABLE "course_assignments" RENAME CONSTRAINT "assignments_pkey" TO "course_assignments_pkey";
ALTER TABLE "course_assignments" RENAME CONSTRAINT "assignments_organization_id_fkey" TO "course_assignments_organization_id_fkey";
ALTER TABLE "course_assignments" RENAME CONSTRAINT "assignments_organization_id_lesson_id_fkey" TO "course_assignments_organization_id_lesson_id_fkey";
ALTER TABLE "course_assignments" RENAME CONSTRAINT "assignments_rubric_id_fkey" TO "course_assignments_rubric_id_fkey";
ALTER INDEX "assignments_lesson_id_key" RENAME TO "course_assignments_lesson_id_key";
ALTER INDEX "assignments_organization_id_lesson_id_key" RENAME TO "course_assignments_organization_id_lesson_id_key";

-- ─── Hand-written invariants ─────────────────────────────────────────────────────────────────────

ALTER TRIGGER "assignments_rubric_owner" ON "course_assignments" RENAME TO "course_assignments_rubric_owner";
