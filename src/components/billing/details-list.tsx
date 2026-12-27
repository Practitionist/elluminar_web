/** Facts to read and not change; one that is missing says so. */
export function DetailsList({ rows }: { rows: Array<[label: string, value: string | null]> }) {
  return (
    <dl className="grid gap-3 text-sm sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt className="text-muted-foreground text-xs font-bold">{label}</dt>
          <dd className="whitespace-pre-line">{value ?? "not set yet"}</dd>
        </div>
      ))}
    </dl>
  );
}
