import { notFound } from "next/navigation";

import { BRAND } from "@/lib/brand";
import { isPublicItem } from "@/lib/catalog-visibility";
import { db } from "@/lib/db";
import { shareImage, SHARE_IMAGE_SIZE } from "@/lib/seo/share-image";
import { pictureForShare } from "@/lib/seo/share-picture";
import { PICTURE_SELECT, pictureOf } from "@/lib/ui/picture";

export const alt = `A project on ${BRAND.name}`;
export const size = SHARE_IMAGE_SIZE;
export const contentType = "image/png";
// Read each time: what is public today may not be tomorrow.
export const dynamic = "force-dynamic";

export default async function Image({ params }: { params: Promise<{ tenantSlug: string; projectSlug: string }> }) {
  const { tenantSlug, projectSlug } = await params;
  const project = await db.project.findFirst({
    where: { organization: { slug: tenantSlug }, product: { slug: projectSlug, status: "PUBLISHED" } },
    select: {
      product: { select: { title: true, visibility: true, ...PICTURE_SELECT } },
      organization: { select: { displayName: true, status: true, sellStatus: true } },
    },
  });
  if (!project || !isPublicItem({ ...project, visibility: project.product.visibility })) notFound();
  return shareImage({
    kind: "Project",
    title: project.product.title,
    by: project.organization.displayName,
    picture: await pictureForShare(pictureOf(project.product)),
  });
}
