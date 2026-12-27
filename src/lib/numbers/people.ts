import "server-only";

import { Prisma } from "@/generated/prisma/client";

/**
 * Who is counted: the one rule for every number about people. Put it in the `WHERE` of a query that calls the users
 * table `u`. Left out are
 *
 * - staff;
 * - invented people. Their addresses end in `.test` or `.invalid`, which nobody can own. An erased account gets such an
 *   address too (`erasedAddress`) and is counted: it stands for a person who was here;
 * - the team of a studio, on the pages of that studio, because they try their own course. With "anywhere", whoever is or
 *   was in the team of any organization: they came to sell or to manage, not to learn. The people an organization brings
 *   in to learn are no team.
 */
export const countedPerson = (teamOf: { organizationId: string } | "anywhere") => Prisma.sql`(
  u."role" = 'USER'
  AND (u."erased_at" IS NOT NULL OR (u."email" NOT LIKE '%.test' AND u."email" NOT LIKE '%.invalid'))
  AND NOT EXISTS (
    SELECT 1 FROM "memberships" team
    WHERE team."user_id" = u."id" AND team."role" <> 'ORG_STUDENT'
      ${teamOf === "anywhere" ? Prisma.empty : Prisma.sql`AND team."organization_id" = ${teamOf.organizationId}::uuid`}
  )
)`;
