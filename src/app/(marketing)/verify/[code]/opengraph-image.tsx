import { notFound } from "next/navigation";

import { loadPublicCredential } from "@/lib/credentials/public-view";
import { shareImage, SHARE_IMAGE_SIZE } from "@/lib/seo/share-image";

export const alt = "A certificate and who holds it";
export const size = SHARE_IMAGE_SIZE;
export const contentType = "image/png";
// Read each time: what is public today may not be tomorrow.
export const dynamic = "force-dynamic";

export default async function Image({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const credential = await loadPublicCredential(decodeURIComponent(code));
  if (!credential || credential.revoked) notFound();
  return shareImage({ kind: credential.holderName, title: credential.title, by: `Issued by ${credential.issuer}` });
}
