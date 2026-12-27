import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import { ActionError } from "@/lib/safe-action";

/**
 * Whether a contract with a college or company, or its free trial, may include a course or project of an outside
 * studio: one that is neither the platform's own organization nor the buyer. Such a contract is paid as one sum and
 * booked as the platform's, so the studio would get nothing. It stays off until there is a rule for the studio's share
 * (issue #127). A credit pool is not concerned: it pays the seller for each item (`credit.ts`).
 */
const OUTSIDE_STUDIOS_IN_CONTRACTS: boolean = false;

/**
 * Goes into an `AND`: callers have an `OR` and an `organization` of their own. Without a buyer it is what a contract
 * with anyone may include.
 */
export const contractItemWhere = (buyerOrganizationId: string | null) =>
  OUTSIDE_STUDIOS_IN_CONTRACTS
    ? {}
    : {
        OR: [
          ...(buyerOrganizationId ? [{ organizationId: buyerOrganizationId }] : []),
          { organization: { isPlatform: true } },
        ],
      };

/** What `canBeInContract` reads of a course or project. */
export const contractItemSelect = {
  title: true,
  organizationId: true,
  organization: { select: { isPlatform: true } },
} as const;

/** A course, a project or their product. Only a plan has no seller, and none is ever in a contract. */
type Item = { organizationId: string | null; organization: { isPlatform: boolean } | null };

/** `contractItemWhere` for an item already in memory. */
export const canBeInContract = (item: Item, buyerOrganizationId: string) =>
  OUTSIDE_STUDIOS_IN_CONTRACTS ||
  item.organizationId === buyerOrganizationId ||
  item.organization?.isPlatform === true;

export const outsideItemMessage = (titles: string[]) =>
  `These belong to another studio: ${titles.join(", ")}. For now, contracts and free trials include only Elluminar's own courses and projects and the organisation's own. Items of other studios can be taken from a credit pool.`;

type Tx = Pick<Prisma.TransactionClient, "license" | "programItem" | "product">;

/** Refuses a contract that names an item it may not include. The whole catalogue names none: it opens only what it may. */
export async function requireContractItems(
  tx: Tx,
  contract: { organizationId: string; programId?: string | null; courseIds: string[] },
) {
  const { organizationId, programId, courseIds } = contract;
  const [items, courses] = await Promise.all([
    programId
      ? tx.programItem.findMany({
          where: { programId, organizationId },
          orderBy: { position: "asc" },
          select: { product: { select: contractItemSelect } },
        })
      : [],
    courseIds.length > 0
      ? tx.product.findMany({
          where: { id: { in: courseIds }, type: "COURSE" },
          select: contractItemSelect,
        })
      : [],
  ]);
  const outside = [...items.map((i) => i.product), ...courses].filter(
    (item) => !canBeInContract(item, organizationId),
  );
  if (outside.length > 0) throw new ActionError(outsideItemMessage(outside.map((i) => i.title)));
}

/** The same for a contract that exists, before staff confirm its value and before it becomes active. */
export async function requireItemsOfContract(tx: Tx, licenseId: string) {
  const { scopeItems, ...contract } = await tx.license.findUniqueOrThrow({
    where: { id: licenseId },
    select: { organizationId: true, programId: true, scopeItems: { select: { courseId: true } } },
  });
  await requireContractItems(tx, { ...contract, courseIds: scopeItems.map((i) => i.courseId) });
}
