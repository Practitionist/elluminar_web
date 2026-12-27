import { gradientForKey } from "@/lib/ui/gradients";
import type { Picture } from "@/lib/ui/picture";
import { cn } from "@/lib/utils";

/**
 * The picture of a course or project, or a gradient tile while it has none. Deterministic
 * per `keyer`, with optional overlay badges and a decorative rotated corner.
 */
export function GradientThumb({
  keyer,
  picture,
  variant = "light",
  className,
  topLeft,
  topRight,
  children,
}: {
  keyer: string;
  picture?: Picture | null;
  variant?: "light" | "dark";
  className?: string;
  topLeft?: React.ReactNode;
  topRight?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div
      className={cn("relative overflow-hidden", className)}
      style={{ backgroundImage: gradientForKey(keyer, variant) }}
    >
      {picture ? (
        // As uploaded: small enough by its limit, and without the bill of an image service.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={picture.url}
          alt={picture.alt}
          loading="lazy"
          decoding="async"
          className="absolute inset-0 size-full object-cover"
        />
      ) : (
        <span
          aria-hidden
          className={cn(
            "pointer-events-none absolute -right-4 -bottom-6 h-24 w-24 rotate-[16deg] rounded-[28px]",
            variant === "dark" ? "bg-white/10" : "bg-white/30",
          )}
        />
      )}
      {topLeft ? <div className="absolute top-3 left-3 z-10">{topLeft}</div> : null}
      {topRight ? (
        <div className="absolute top-3 right-3 z-10">{topRight}</div>
      ) : null}
      {children}
    </div>
  );
}
