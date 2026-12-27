import Link from "next/link";

import { Button } from "@/components/ui/button";

export type WayBack = { href: string; label: string };

/** What a person reads when there is no page to show, and where they can go from there. */
export function StatusScreen({
  title,
  text,
  back,
  onRetry,
}: {
  title: string;
  text: string;
  back: WayBack;
  onRetry?: () => void;
}) {
  return (
    <div className="mx-auto flex w-full max-w-lg flex-1 flex-col items-center justify-center px-4 py-24 text-center">
      <h1 className="font-display text-3xl font-medium tracking-tight">{title}</h1>
      <p className="mt-3 text-muted-foreground">{text}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        {onRetry ? (
          <Button type="button" onClick={onRetry} className="rounded-full">
            Try again
          </Button>
        ) : null}
        <Button render={<Link href={back.href} />} variant="outline" className="rounded-full">
          {back.label}
        </Button>
      </div>
    </div>
  );
}

export function NotFoundScreen({ back }: { back: WayBack }) {
  return (
    <StatusScreen
      title="Page not found"
      text="The address may be wrong, or the page is no longer there."
      back={back}
    />
  );
}
