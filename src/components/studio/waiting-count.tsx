import { countWaiting } from "@/lib/interests/entries";

/** How many asked to be told when this item, or a seat in one of its full cohorts, can be had. Never who. */
export async function WaitingCount({ productId }: { productId: string }) {
  const rows = await countWaiting(productId);
  if (rows.length === 0) return null;
  return (
    <p className="text-sm text-muted-foreground">
      Waiting to hear from us:{" "}
      {rows
        .map(
          ({ cohort, people }) =>
            `${people === 1 ? "1 person" : `${people} people`} ${cohort ? `for a seat in ${cohort}` : "for this to open"}`,
        )
        .join(", ")}
      . They get one email when it is possible. We don&apos;t show who they are.
    </p>
  );
}
