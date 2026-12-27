import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { CatalogVisibility, OrgSideStatus, OrgStatus } from "@/generated/prisma/enums";
import { rolesWith } from "@/lib/auth/permissions";
import { isPlatformAdmin } from "@/lib/auth/roles";
import { APPROVED_SELLER, canSell } from "@/lib/auth/tenant-access";
import { getSession } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { accessGrantingEnrollmentWhere } from "@/lib/learning/enrollment";

/**
 * What the public catalogue lists, as a filter on products: published, on the marketplace, from an approved seller.
 * A seller that is suspended (or was never approved) drops out of every listing at once.
 */
export const LISTED_WHERE = {
  status: "PUBLISHED",
  visibility: "MARKETPLACE",
  organization: APPROVED_SELLER,
} satisfies Prisma.ProductWhereInput;

type CatalogItem = {
  id: string;
  organizationId: string;
  visibility: CatalogVisibility;
  organization: { status: OrgStatus; sellStatus: OrgSideStatus };
};

/** Readable by anyone who has the link: STUDIO_PAGE_ONLY is listed on the storefront, PRIVATE nowhere. */
export function isPublicItem(item: Pick<CatalogItem, "visibility" | "organization">): boolean {
  return canSell(item.organization) && item.visibility !== "PRIVATE";
}

/**
 * Whether the current visitor may see the page of a course that is not published: the people who write it, and platform
 * staff. For everyone else, people who hold it included, the page does not exist.
 */
export async function canPreviewItem(organizationId: string): Promise<boolean> {
  const user = (await getSession())?.user;
  if (!user) return false;
  if (isPlatformAdmin(user.role)) return true;
  const writes = await db.membership.count({
    where: {
      organizationId,
      userId: user.id,
      status: "ACTIVE",
      role: { in: rolesWith("content.edit") },
    },
  });
  return writes > 0;
}

/**
 * Whether the current visitor may open a published course's or project's page. A PRIVATE item, or
 * one whose organization isn't approved to sell, exists only for that organization's members, people who
 * already hold it, and platform staff. Everyone else gets the same 404 as for a wrong address.
 */
export async function canOpenItem(type: "COURSE" | "PROJECT", item: CatalogItem): Promise<boolean> {
  if (isPublicItem(item)) return true;
  const user = (await getSession())?.user;
  if (!user) return false;
  if (isPlatformAdmin(user.role)) return true;
  const member = await db.membership.count({
    where: { organizationId: item.organizationId, userId: user.id, status: "ACTIVE" },
  });
  if (member > 0) return true;
  const held =
    type === "COURSE"
      ? await db.enrollment.count({
          where: { userId: user.id, courseId: item.id, ...accessGrantingEnrollmentWhere() },
        })
      : await db.projectRun.count({
          where: {
            userId: user.id,
            projectId: item.id,
            status: { notIn: ["WITHDRAWN", "REFUNDED"] },
          },
        });
  return held > 0;
}
