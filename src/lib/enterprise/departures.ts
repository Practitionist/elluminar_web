import "server-only";

import type { Prisma } from "@/generated/prisma/client";
/**
 * Keeps an organization's view of a person's name and email as it was on the day they left it
 * (`Membership.leftName` and `leftEmail`), and lets it follow them again once they are back.
 *
 * A learner has left when their membership ended, or when they have no seat on an active licence and
 * the organization has no active credit pool. Staff of the organization leave with their membership.
 * Call it in the transaction that ends or starts one of these; repeating it changes nothing.
 */
export async function recordDepartures(
  tx: Prisma.TransactionClient,
  organizationId: string,
  userId?: string,
) {
  // First and on its own, so that the next statement sees what another change to them has committed.
  await tx.$queryRaw`
    SELECT "id" FROM "memberships"
     WHERE "organization_id" = ${organizationId}::uuid
       AND (${userId ?? null}::uuid IS NULL OR "user_id" = ${userId ?? null}::uuid)
     ORDER BY "id" FOR UPDATE`;
  await tx.$executeRaw`
    UPDATE "memberships" m
       SET "left_name" = CASE WHEN p."here" THEN NULL ELSE p."name" END,
           "left_email" = CASE WHEN p."here" THEN NULL ELSE p."email" END,
           "updated_at" = now()
      FROM (
        SELECT x."id", u."name", u."email",
               x."status" <> 'REMOVED' AND (
                 x."role" <> 'MEMBER'
                 OR EXISTS (
                   SELECT 1 FROM "license_seats" s JOIN "org_licenses" l ON l."id" = s."license_id"
                    WHERE s."organization_id" = x."organization_id" AND s."user_id" = x."user_id"
                      AND s."status" = 'ACTIVATED' AND l."status" = 'ACTIVE')
                 OR EXISTS (
                   SELECT 1 FROM "org_licenses" l
                    WHERE l."organization_id" = x."organization_id"
                      AND l."kind" = 'CREDIT_POOL' AND l."status" = 'ACTIVE')
               ) AS "here"
          FROM "memberships" x JOIN "users" u ON u."id" = x."user_id"
         WHERE x."organization_id" = ${organizationId}::uuid
           AND (${userId ?? null}::uuid IS NULL OR x."user_id" = ${userId ?? null}::uuid)
      ) p
     WHERE m."id" = p."id" AND p."here" = (m."left_email" IS NOT NULL)`;
}
