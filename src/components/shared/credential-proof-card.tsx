import { BadgeCheck } from "lucide-react";

import { cn } from "@/lib/utils";

import { Pill } from "./pill";

type Rubric = { label: string; /** Percent. */ score: number };

export type CredentialProofData = {
  code?: string;
  holderName?: string;
  holderInitials?: string;
  title?: string;
  meta?: string;
  gradeLabel?: string;
  rubric?: Rubric[];
  reviewerName?: string;
  reviewerInitials?: string;
};

const SAMPLE: Required<Omit<CredentialProofData, "holderInitials" | "reviewerInitials">> & {
  holderInitials: string;
  reviewerInitials: string;
} = {
  // Deliberately not a plausible-looking code: this card is a marketing
  // illustration, and a realistic code invites visitors to type it into
  // /verify, where it correctly resolves to "Not found" and reads as broken.
  code: "EL-SAMPLE",
  holderName: "Sample student",
  holderInitials: "SL",
  title: "Payments API",
  meta: "Sample sprint project",
  gradeLabel: "Overall result 85%",
  rubric: [
    { label: "Architecture", score: 90 },
    { label: "Code quality", score: 80 },
    { label: "Ops readiness", score: 85 },
  ],
  reviewerName: "Sample mentor",
  reviewerInitials: "SR",
};

/**
 * Marketing illustration of a verified credential — the product's core
 * differentiator. Sample data by default; override any field.
 */
export function CredentialProofCard({
  data,
  className,
}: {
  data?: CredentialProofData;
  className?: string;
}) {
  const c = { ...SAMPLE, ...data };
  return (
    <div
      className={cn(
        "overflow-hidden rounded-3xl border border-border bg-card shadow-xl shadow-foreground/5",
        className,
      )}
    >
      {/* valid banner */}
      <div className="flex items-center gap-3 border-b border-success/20 bg-success-subtle px-6 py-3.5">
        <span className="inline-flex size-8 items-center justify-center rounded-full bg-success text-success-foreground">
          <BadgeCheck className="size-4" />
        </span>
        <span className="flex-1 text-sm font-extrabold text-success-subtle-foreground">
          Sample credential · for illustration only
        </span>
        <span className="rounded-lg border border-success/20 bg-card px-3 py-1.5 font-mono text-xs font-semibold text-success-subtle-foreground">
          {c.code}
        </span>
      </div>

      <div className="p-6">
        {/* holder */}
        <div className="mb-5 flex items-center gap-3.5">
          <span className="inline-flex size-14 items-center justify-center rounded-full bg-primary-subtle text-lg font-extrabold text-primary-subtle-foreground">
            {c.holderInitials}
          </span>
          <div className="flex-1">
            <div className="text-lg font-extrabold text-foreground">
              {c.holderName}
            </div>
            <div className="text-xs font-semibold text-muted-foreground">
              {c.title} · {c.meta}
            </div>
          </div>
          <Pill tone="distinction">{c.gradeLabel}</Pill>
        </div>

        {/* rubric bars */}
        <div className="grid gap-x-7 gap-y-2.5 sm:grid-cols-2">
          {c.rubric.map((r) => {
            return (
              <div
                key={r.label}
                className="grid grid-cols-[auto_1fr_auto] items-center gap-2.5 text-xs font-bold text-muted-foreground"
              >
                <span className="w-24">{r.label}</span>
                <span className="h-[7px] rounded-full bg-muted">
                  <span
                    className="block h-[7px] rounded-full bg-success"
                    style={{ width: `${r.score}%` }}
                  />
                </span>
                <span className="w-8 text-right font-extrabold text-foreground">
                  {r.score}%
                </span>
              </div>
            );
          })}
        </div>

        {/* reviewer */}
        <div className="mt-5 flex items-center gap-3 rounded-2xl bg-muted/60 px-4 py-3">
          <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-[11px] font-extrabold text-primary-subtle-foreground">
            {c.reviewerInitials}
          </span>
          <span className="flex-1 text-xs font-semibold text-muted-foreground">
            Reviewed by {c.reviewerName}
          </span>
        </div>
      </div>
    </div>
  );
}
