import type { MetadataRoute } from "next";

import { BRAND } from "@/lib/brand";

/** Lets a phone put the site on its home screen, which an iPhone needs before it shows our messages. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/learn",
    name: BRAND.name,
    short_name: BRAND.name,
    description: BRAND.tagline,
    start_url: "/learn",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    icons: [192, 512].map((size) => ({ src: `/app-icon/${size}`, sizes: `${size}x${size}`, type: "image/png" })),
  };
}
