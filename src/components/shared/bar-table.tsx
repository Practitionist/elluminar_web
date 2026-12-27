import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export type BarRow = {
  key: string;
  label: string;
  /** Under the label, in small print. */
  hint?: string;
  /** Length of the bar, 0 to 1. */
  share: number;
  cells: React.ReactNode[];
};

/**
 * A picture of horizontal bars that is a real table: a screen reader reads the caption, the headings and every number,
 * and never meets the bars, which only repeat them. `caption` is read out and not shown.
 */
export function BarTable({ caption, columns, rows }: { caption: string; columns: string[]; rows: BarRow[] }) {
  return (
    <Table>
      <TableCaption className="sr-only">{caption}</TableCaption>
      <TableHeader>
        <TableRow>
          {columns.map((column, i) => (
            <TableHead key={column} scope="col" className={i === 0 ? "w-full" : "text-right"}>
              {column}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.key}>
            <TableHead scope="row" className="h-auto min-w-40 py-2.5 whitespace-normal">
              <span className="font-bold break-words">{row.label}</span>
              {row.hint ? (
                <span className="block text-xs font-normal text-muted-foreground">{row.hint}</span>
              ) : null}
              <span aria-hidden className="mt-1.5 block h-2.5 rounded-full bg-muted">
                <span
                  className="block h-full rounded-full bg-primary"
                  style={{ width: `${Math.round(Math.min(1, Math.max(0, row.share)) * 100)}%` }}
                />
              </span>
            </TableHead>
            {row.cells.map((cell, i) => (
              <TableCell key={columns[i + 1]} className="text-right align-bottom tabular-nums">
                {cell}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
