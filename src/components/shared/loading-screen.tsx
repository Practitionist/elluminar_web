import { Skeleton } from "@/components/ui/skeleton";

/** For every `loading.tsx`: the outline of a heading and what follows it. */
export function LoadingScreen() {
  return (
    <div role="status" className="mx-auto w-full max-w-6xl space-y-4 p-4">
      <span className="sr-only">Loading</span>
      <Skeleton className="h-9 w-64 max-w-full" />
      <Skeleton className="h-4 w-96 max-w-full" />
      <div className="grid gap-4 pt-4 sm:grid-cols-2 lg:grid-cols-3">
        {[1, 2, 3].map((n) => (
          <Skeleton key={n} className="h-40 rounded-2xl" />
        ))}
      </div>
    </div>
  );
}
