import "server-only";

import type { Prisma } from "@/generated/prisma/client";

/**
 * A course or a project is two rows: the product, and its own. Whoever changes either one after reading them, or decides
 * about both, takes this lock first and for both. Its place among the other locks is in `src/lib/commerce/AGENTS.md`.
 */
export async function lockProduct(tx: Prisma.TransactionClient, productId: string) {
  await tx.$queryRaw`SELECT "id" FROM "products" WHERE "id" = ${productId}::uuid FOR UPDATE`;
}
