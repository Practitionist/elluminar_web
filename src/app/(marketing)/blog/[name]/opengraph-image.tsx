import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { notFound } from "next/navigation";

import { publishedArticle, publishedArticles } from "@/lib/blog/articles";
import { BRAND } from "@/lib/brand";
import { shareImage, SHARE_IMAGE_SIZE } from "@/lib/seo/share-image";
import { readImageHeader } from "@/lib/seo/share-picture";

export const alt = `An article on ${BRAND.name}`;
export const size = SHARE_IMAGE_SIZE;
export const contentType = "image/png";
export const dynamicParams = false;
export const generateStaticParams = () => publishedArticles().map(({ name }) => ({ name }));

export default async function Image({ params }: { params: Promise<{ name: string }> }) {
  const article = publishedArticle((await params).name);
  if (!article) notFound();
  const bytes = readFileSync(join(process.cwd(), "public", "blog", basename(article.picture)));
  const image = readImageHeader(bytes);
  return shareImage({
    kind: "Article",
    title: article.title,
    by: article.author,
    picture: image ? `data:${image.mime};base64,${bytes.toString("base64")}` : null,
  });
}
