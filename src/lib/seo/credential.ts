import type { Metadata } from "next";

import { loadPublicCredential } from "@/lib/credentials/public-view";
import { shareMetadata } from "@/lib/seo/share";

/**
 * A certificate's pages stay out of search engines. A shared link to a valid one shows the holder and
 * what it is for, and never a grade or a score, whatever the holder chose for the page. A revoked or
 * unknown code shows nothing.
 */
export async function credentialMetadata(
  pageTitle: string,
  code: string,
  suffix: string,
): Promise<Metadata> {
  const robots = { index: false };
  const credential = await loadPublicCredential(decodeURIComponent(code));
  if (!credential || credential.revoked) return { title: pageTitle, robots };
  return {
    ...shareMetadata({
      title: `${credential.holderName}: ${credential.title}`,
      description: `Issued by ${credential.issuer}. Check that it is valid on its verification page.`,
      path: `/verify/${credential.code}${suffix}`,
    }),
    robots,
  };
}
