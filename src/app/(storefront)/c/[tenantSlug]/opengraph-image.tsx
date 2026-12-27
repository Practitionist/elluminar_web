import { notFound } from "next/navigation";

import { BRAND } from "@/lib/brand";
import { db } from "@/lib/db";
import { shareImage, SHARE_IMAGE_SIZE } from "@/lib/seo/share-image";

export const alt = `A studio on ${BRAND.name}`;
export const size = SHARE_IMAGE_SIZE;
export const contentType = "image/png";
// Read each time: what is public today may not be tomorrow.
export const dynamic = "force-dynamic";

export default async function Image({ params }: { params: Promise<{ tenantSlug: string }> }) {
  const { tenantSlug } = await params;
  const organization = await db.organization.findUnique({
    where: { slug: tenantSlug, status: "APPROVED" },
    select: { displayName: true },
  });
  if (!organization) notFound();
  return shareImage({ kind: "Studio", title: organization.displayName, by: `Courses and projects on ${BRAND.name}` });
}
