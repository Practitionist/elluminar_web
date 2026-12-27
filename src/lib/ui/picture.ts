import { env } from "@/env";
import type { Prisma } from "@/generated/prisma/client";

/** The picture of a course or a project. Without one, its page and its card show the colour pattern. */
export type Picture = { url: string; alt: string };

/** What `pictureOf` needs of a product. */
export const PICTURE_SELECT = {
  thumbnailAlt: true,
  thumbnailAsset: { select: { bucket: true, path: true } },
} satisfies Prisma.ProductSelect;

type WithPicture = {
  thumbnailAlt: string | null;
  thumbnailAsset: { bucket: string | null; path: string | null } | null;
};

/** Its fixed address in the bucket that anyone can read: no call to storage, and nothing that ends. */
export function pictureOf(product: WithPicture): Picture | null {
  const file = product.thumbnailAsset;
  if (!env.NEXT_PUBLIC_SUPABASE_URL || !file?.path || file.bucket !== "public-assets") return null;
  return {
    url: new URL(`/storage/v1/object/public/${file.bucket}/${file.path}`, env.NEXT_PUBLIC_SUPABASE_URL).href,
    alt: product.thumbnailAlt ?? "",
  };
}
