import { notFound } from "next/navigation";

import { canSell } from "@/lib/auth/tenant-access";
import { BRAND } from "@/lib/brand";
import { db } from "@/lib/db";
import { shareImage, SHARE_IMAGE_SIZE } from "@/lib/seo/share-image";

const KIND = { STUDIO: "Studio", COLLEGE: "College", COMPANY: "Company" } as const;

export const alt = `An organisation on ${BRAND.name}`;
export const size = SHARE_IMAGE_SIZE;
export const contentType = "image/png";
// Read each time: what is public today may not be tomorrow.
export const dynamic = "force-dynamic";

export default async function Image({ params }: { params: Promise<{ tenantSlug: string }> }) {
  const { tenantSlug } = await params;
  const organization = await db.organization.findUnique({
    where: { slug: tenantSlug, status: "APPROVED" },
    select: { displayName: true, type: true, status: true, sellStatus: true },
  });
  if (!organization) notFound();
  return shareImage({
    kind: KIND[organization.type],
    title: organization.displayName,
    by: canSell(organization) ? `Courses and projects on ${BRAND.name}` : `On ${BRAND.name}`,
  });
}
