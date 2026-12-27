import type { Prisma } from "@/generated/prisma/client";

// A relative path, because the seed runs this file too.
import { uuidv7 } from "./uuid";

export type NewProduct = Omit<Prisma.ProductUncheckedCreateInput, "id">;

/**
 * What `product.create` gets, always through this. Prisma doesn't fill in a product's id: the id is part of the key to its
 * version, and an input without foreign keys, such as a plan's, has no field for it, so the compiler says nothing either.
 * `tests/unit/new-product.test.ts` finds a create that goes around this.
 */
export const newProduct = (data: NewProduct): Prisma.ProductUncheckedCreateInput => ({
  id: uuidv7(),
  ...data,
});
