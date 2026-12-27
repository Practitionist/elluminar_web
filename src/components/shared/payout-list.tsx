import type { PayoutStatus } from "@/generated/prisma/enums";
import { entryInWords, type PayoutWithLines } from "@/lib/commerce/payout-lines";
import { formatIstDate } from "@/lib/ist";
import { formatMoney } from "@/lib/money";

import { Pill, type PillTone } from "./pill";

const STATUS: Record<PayoutStatus, { word: string; tone: PillTone }> = {
  DRAFT: { word: "prepared, not paid yet", tone: "info" },
  PROCESSING: { word: "on its way", tone: "info" },
  PAID: { word: "paid", tone: "success" },
  FAILED: { word: "failed", tone: "destructive" },
  CANCELLED: { word: "cancelled", tone: "neutral" },
};

const signed = (minor: bigint, currency: string) =>
  `${minor < 0n ? "−" : "+"}${formatMoney(minor < 0n ? -minor : minor, currency)}`;

/** Every sale, refund, lost dispute and fee that a payout covers. */
export function PayoutLines({ payout }: { payout: PayoutWithLines }) {
  return (
    <ul className="space-y-1.5 text-sm">
      {payout.items.map(({ id, amountMinor, ledgerEntry }) => {
        const words = entryInWords(ledgerEntry.transaction);
        const earlier = ledgerEntry.transaction.kind === "PAYOUT";
        return (
          <li key={id} className="flex items-baseline justify-between gap-3">
            <span className="min-w-0">
              {earlier ? "Earlier payout, already sent" : words.label}
              <span className="text-muted-foreground">
                {earlier ? "" : ` · ${words.detail}`} · {formatIstDate(ledgerEntry.createdAt)}
              </span>
            </span>
            <span className="font-medium tabular-nums">{signed(amountMinor, payout.currency)}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** Payouts with what each one covers. `name` says whose it is, where the page shows more than one person's. */
export function PayoutList({
  payouts,
  name,
}: {
  payouts: PayoutWithLines[];
  name?: (payout: PayoutWithLines) => string | undefined;
}) {
  return (
    <div className="space-y-2 text-sm">
      {payouts.map((p) => (
        <details key={p.id} className="border-border bg-card rounded-2xl border px-4 py-3">
          <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2">
            <span>
              {[name?.(p), formatIstDate(p.processedAt ?? p.createdAt), p.providerRef]
                .filter(Boolean)
                .join(" · ")}
            </span>
            <span className="flex items-center gap-2">
              <span className="font-medium tabular-nums">{formatMoney(p.amountMinor, p.currency)}</span>
              <Pill tone={STATUS[p.status].tone}>{STATUS[p.status].word}</Pill>
            </span>
          </summary>
          <div className="border-border mt-3 border-t pt-3">
            {p.failureReason ? <p className="mb-2">Why it failed: {p.failureReason}</p> : null}
            {p.items.length > 0 ? (
              <PayoutLines payout={p} />
            ) : (
              <p className="text-muted-foreground">
                This payout was recorded before payouts listed what they cover.
              </p>
            )}
          </div>
        </details>
      ))}
    </div>
  );
}
