import Link from "next/link";

import { Button } from "@/components/ui/button";

/** The catalogue with nothing in it at all, as opposed to a search with no matches. */
export function NothingPublished({ title, body }: { title: string; body: string }) {
  return (
    <div className="mt-12 rounded-3xl border border-dashed border-border bg-card px-6 py-16 text-center">
      <h2 className="font-display text-2xl font-medium tracking-tight">{title}</h2>
      <p className="mx-auto mt-3 max-w-md text-muted-foreground">{body}</p>
      <Button
        render={<Link href="/onboarding" />}
        variant="outline"
        className="mt-6 rounded-full"
      >
        Teach on elluminar
      </Button>
    </div>
  );
}
