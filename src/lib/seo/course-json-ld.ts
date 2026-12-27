/**
 * A course as structured data for search engines. Prices are the ones on the page, from the same
 * rows, written from whole paise without going through a float.
 */
type Price = { amountMinor: bigint; currency: string };

export type CourseForJsonLd = {
  title: string;
  description: string;
  url: string;
  studio: { name: string; url: string };
  estimatedMinutes: number | null;
  /** Null when the course is not sold self-paced. */
  selfPacedPrice: Price | null;
  cohorts: Array<{ name: string; startsAt: Date; price: Price | null; full: boolean }>;
};

export const decimalPrice = (minor: bigint) =>
  `${minor / 100n}.${String(minor % 100n).padStart(2, "0")}`;

function offer(price: Price, url: string, name?: string, full = false) {
  return {
    "@type": "Offer",
    ...(name ? { name } : {}),
    price: decimalPrice(price.amountMinor),
    priceCurrency: price.currency,
    category: price.amountMinor > 0n ? "Paid" : "Free",
    availability: `https://schema.org/${full ? "SoldOut" : "InStock"}`,
    url,
  };
}

export function courseJsonLd(course: CourseForJsonLd) {
  const { url, estimatedMinutes, selfPacedPrice } = course;
  const offers = [
    ...(selfPacedPrice ? [offer(selfPacedPrice, url)] : []),
    ...course.cohorts.flatMap((c) => (c.price ? [offer(c.price, url, c.name, c.full)] : [])),
  ];
  const instances = [
    ...(selfPacedPrice
      ? [
          {
            "@type": "CourseInstance",
            courseMode: "Online",
            ...(estimatedMinutes ? { courseWorkload: `PT${estimatedMinutes}M` } : {}),
          },
        ]
      : []),
    ...course.cohorts.map((c) => ({
      "@type": "CourseInstance",
      name: c.name,
      courseMode: "Online",
      startDate: c.startsAt.toISOString(),
    })),
  ];
  return {
    "@context": "https://schema.org",
    "@type": "Course",
    name: course.title,
    description: course.description,
    url,
    provider: { "@type": "Organization", name: course.studio.name, url: course.studio.url },
    ...(offers.length > 0 ? { offers } : {}),
    ...(instances.length > 0 ? { hasCourseInstance: instances } : {}),
  };
}
