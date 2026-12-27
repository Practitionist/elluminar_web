import "server-only";

import type { Prisma } from "@/generated/prisma/client";

/**
 * A course or a project is two rows: the product, and its own. Whoever changes either one after reading them, or decides
 * about both, takes this lock first and for both. Its place among the other locks is in `src/lib/commerce/AGENTS.md`.
 *
 * `sellerId` is the studio the caller acts for: a product of another one is neither locked nor waited for, and the
 * answer is false. Only staff, who decide about every studio's, pass null.
 */
export async function lockProduct(
  tx: Prisma.TransactionClient,
  productId: string,
  sellerId: string | null,
): Promise<boolean> {
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT "id" FROM "products"
     WHERE "id" = ${productId}::uuid AND (${sellerId}::uuid IS NULL OR "organization_id" = ${sellerId}::uuid) FOR UPDATE`;
  return rows.length === 1;
}
