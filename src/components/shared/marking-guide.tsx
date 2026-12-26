/** The criteria of a marking guide, with their weights and levels. */
export function MarkingGuide({
  criteria,
}: {
  criteria: Array<{
    id: string;
    name: string;
    description: string | null;
    weightBps: number;
    levels: Array<{ id: string; label: string; description: string | null; scoreBps: number }>;
  }>;
}) {
  return (
    <ul className="space-y-2 text-sm">
      {criteria.map((c) => (
        <li key={c.id}>
          <span className="font-semibold">
            {c.name} ({c.weightBps / 100}%)
          </span>
          {c.description ? <span className="text-muted-foreground"> {c.description}</span> : null}
          {c.levels.length > 0 ? (
            <ul className="text-muted-foreground mt-1 list-disc pl-5 text-xs">
              {c.levels.map((l) => (
                <li key={l.id}>
                  {l.label} ({l.scoreBps / 100}%){l.description ? `: ${l.description}` : ""}
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
