-- The database takes the words people read on the screens (issue #113, step 3). Only names change: every statement is a
-- rename, so no row, rule or index is rebuilt. Constraints, indexes, CHECKs and the WHEN of a trigger follow a renamed
-- table, column or value by themselves; the body of a plpgsql function does not, so the one function that names a
-- renamed column (`invoices_guard`) is written again.
-- `prisma migrate diff` cannot see a rename. The names Prisma derives were taken from its output before and after.

-- ─── Studio, company and college ─────────────────────────────────────────────────────────────────
ALTER TYPE "OrgType" RENAME VALUE 'CREATOR' TO 'STUDIO';
ALTER TYPE "OrgType" RENAME VALUE 'ENTERPRISE' TO 'COMPANY';
ALTER TYPE "OrgType" RENAME VALUE 'UNIVERSITY' TO 'COLLEGE';
