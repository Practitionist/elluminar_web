import { notFound } from "next/navigation";

import { BRAND } from "@/lib/brand";
import { isPublicItem } from "@/lib/catalog-visibility";
import { db } from "@/lib/db";
import { shareImage, SHARE_IMAGE_SIZE } from "@/lib/seo/share-image";
import { pictureForShare } from "@/lib/seo/share-picture";
import { PICTURE_SELECT, pictureOf } from "@/lib/ui/picture";

export const alt = `A course on ${BRAND.name}`;
export const size = SHARE_IMAGE_SIZE;
export const contentType = "image/png";
// Read each time: what is public today may not be tomorrow.
export const dynamic = "force-dynamic";

export default async function Image({ params }: { params: Promise<{ tenantSlug: string; courseSlug: string }> }) {
  const { tenantSlug, courseSlug } = await params;
  const course = await db.course.findFirst({
    where: { organization: { slug: tenantSlug }, product: { slug: courseSlug, status: "PUBLISHED" } },
    select: {
      product: { select: { title: true, visibility: true, ...PICTURE_SELECT } },
      organization: { select: { displayName: true, status: true, sellStatus: true } },
    },
  });
  if (!course || !isPublicItem({ ...course, visibility: course.product.visibility })) notFound();
  return shareImage({
    kind: "Course",
    title: course.product.title,
    by: course.organization.displayName,
    picture: await pictureForShare(pictureOf(course.product)),
  });
}
