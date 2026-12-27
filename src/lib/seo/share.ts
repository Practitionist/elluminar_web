/**
 * What a public page says about itself when its link is shared. Only for pages that anyone may open:
 * a private or unpublished item gets none of it. The picture comes from the page's
 * `opengraph-image.tsx`, and Next.js uses it for Twitter too.
 */
import type { Metadata } from "next";

import { BRAND } from "@/lib/brand";

const DESCRIPTION_MAX = 200;

/** One line, cut between words. */
export function shortText(text: string, max = DESCRIPTION_MAX): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max / 2)).trimEnd()}…`;
}

export function shareMetadata(input: {
  title: string;
  description?: string | null;
  path: string;
}): Metadata {
  const { title, path } = input;
  const description = shortText(input.description ?? "") || undefined;
  return {
    title,
    description,
    openGraph: { type: "website", siteName: BRAND.name, title, description, url: path },
    twitter: { card: "summary_large_image", title, description },
  };
}

/** For a page only some people may open: its name in their tab, and nothing to share. */
export const unsharedMetadata = (title: string): Metadata => ({ title, robots: { index: false } });
