import type { ContentDecisionKind } from "@/generated/prisma/enums";
import { formatIstDate } from "@/lib/ist";

const WHAT: Record<ContentDecisionKind, string> = {
  SENT_BACK: "Our team sent this back",
  TAKEN_DOWN: "Our team took this off sale",
};

/** Why staff refused a course or project or took it off sale, for the studio and for whoever reviews it next. */
export function DecisionNote({
  decision,
}: {
  decision: { kind: ContentDecisionKind; reason: string; createdAt: Date } | null;
}) {
  if (!decision) return null;
  return (
    <div role="note" className="rounded-2xl border border-destructive p-5 text-sm">
      <p className="font-semibold">
        {WHAT[decision.kind]} on {formatIstDate(decision.createdAt)}:
      </p>
      <p className="mt-1 whitespace-pre-line">{decision.reason}</p>
      {decision.kind === "TAKEN_DOWN" ? (
        <p className="mt-2 text-muted-foreground">
          People who already have it keep it. It is sold again only after a new approval.
        </p>
      ) : null}
    </div>
  );
}
