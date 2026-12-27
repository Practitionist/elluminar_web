import Link from "next/link";

import { Pill } from "@/components/shared";
import { formatIstDate } from "@/lib/ist";
import { formatMoney } from "@/lib/money";

/** Every version of a contract's proforma, the newest first. */
export function ProformaList({
  proformas,
}: {
  proformas: Array<{
    id: string;
    number: string;
    issuedAt: Date;
    dueAt: Date;
    totalMinor: bigint;
    currency: string;
    cancelledAt: Date | null;
    replacedBy: { number: string } | null;
  }>;
}) {
  if (proformas.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">No proforma invoice has been issued yet.</p>
    );
  }
  return (
    <ul className="space-y-2 text-sm">
      {proformas.map((p) => (
        <li
          key={p.id}
          className="border-border flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2"
        >
          <span className="flex flex-wrap items-center gap-2">
            <Link
              href={`/proformas/${p.id}`}
              className="text-primary font-semibold hover:underline"
            >
              {p.number}
            </Link>
            <span className="text-muted-foreground">
              issued {formatIstDate(p.issuedAt)}, due {formatIstDate(p.dueAt)}
            </span>
            {p.cancelledAt && (
              <Pill tone="neutral">
                {p.replacedBy ? `replaced by ${p.replacedBy.number}` : "withdrawn"}
              </Pill>
            )}
          </span>
          <span className="font-bold">{formatMoney(p.totalMinor, p.currency)}</span>
        </li>
      ))}
    </ul>
  );
}
