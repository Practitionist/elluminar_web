import { Star } from "lucide-react";

import { cn } from "@/lib/utils";

/** The stars of one review. A screen reader hears the number. */
export function ReviewStars({ stars, className }: { stars: number; className?: string }) {
  return (
    <span role="img" aria-label={`${stars} out of 5 stars`} className={cn("inline-flex gap-0.5", className)}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          aria-hidden
          className={cn("size-4", n <= stars ? "fill-distinction text-distinction" : "text-muted-foreground/50")}
        />
      ))}
    </span>
  );
}
