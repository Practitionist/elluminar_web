import type { ProjectReviewKind, ProjectReviewStatus } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";
import { REFUND_RULE_VERSION, refundRuleOf } from "@/lib/commerce/refund-rule";
import { formatIstDate, formatIstDateTime } from "@/lib/ist";
import {
  DAY_MS,
  isBeforeKickoff,
  isUnfinishedRun,
  MENTOR_VACANCY_REFUND_DAYS,
  mentorMissedKickoff,
  runStateSelect,
  vacancyIsOverdue,
  vacantSince,
  type RunState,
} from "@/lib/learning/project-runs";
import { formatMoney } from "@/lib/money";

/**
 * What a bought project can be refunded for. `projectRefund` is the only place that decides: the student's
 * pages ask it as of now, `requestRefund` as of the request, and `decideRefund` again as of the request,
 * under the run's lock. `refund-terms.ts` says the same to buyers. Why: ADR 0023.
 */

/** Everything the rule reads. Pages may select more; the rule filters the reviews itself. */
export const refundStateSelect = {
  ...runStateSelect,
  projectReviews: { select: { kind: true, status: true, completedAt: true } },
  orderItem: { select: { refundRuleVersion: true } },
} satisfies Prisma.ProjectRunSelect;

export type RefundState = RunState & {
  projectReviews: Array<{
    kind: ProjectReviewKind;
    status: ProjectReviewStatus;
    completedAt: Date | null;
  }>;
  /** Null for a run nobody paid for here, which has no refund. */
  orderItem: { refundRuleVersion: number } | null;
};

export type ProjectRefund =
  | { share: "FULL"; why: "NOT_STARTED" | "MENTOR_MISSED_KICKOFF" | "NO_MENTOR" }
  | { share: "HALF"; why: "NOT_REVIEWED" }
  | { share: "NONE"; why: "REVIEWED" | "OVER" };

/** By the version the project was sold under. */
const RULES: Record<number, (run: RefundState, at: Date) => ProjectRefund> = { 1: projectRefundV1 };

export const projectRefund = (run: RefundState, at: Date): ProjectRefund =>
  refundRuleOf(RULES, run.orderItem?.refundRuleVersion ?? REFUND_RULE_VERSION)(run, at);

function projectRefundV1(run: RefundState, at: Date): ProjectRefund {
  if (!isUnfinishedRun(run.status)) return { share: "NONE", why: "OVER" };
  if (mentorMissedKickoff(run)) return { share: "FULL", why: "MENTOR_MISSED_KICKOFF" };
  if (isBeforeKickoff(run, at)) return { share: "FULL", why: "NOT_STARTED" };
  if (vacancyIsOverdue(vacantSince(run), at)) return { share: "FULL", why: "NO_MENTOR" };
  // A mentor's completed review of the student's work, whatever it decided. A step that the student checks
  // alone opens none, and a machine's first pass is not a mentor's.
  const reviewed = run.projectReviews.some(
    (r) =>
      r.kind !== "AI_FIRST_PASS" &&
      r.status === "COMPLETED" &&
      (r.completedAt === null || r.completedAt <= at),
  );
  return reviewed ? { share: "NONE", why: "REVIEWED" } : { share: "HALF", why: "NOT_REVIEWED" };
}

/** Half of what was paid for the item after its discounts. An odd paisa goes to the student. */
export const halfRefundMinor = (paidMinor: bigint): bigint => (paidMinor + 1n) / 2n;

/** What goes back of an item that cost `paidMinor`. Zero when nothing does. */
export function refundMinor(refund: ProjectRefund, paidMinor: bigint): bigint {
  if (refund.share === "FULL") return paidMinor;
  return refund.share === "HALF" ? halfRefundMinor(paidMinor) : 0n;
}

/** What the student would get back today, why, and until when: read before they confirm. */
export function refundInWords(
  refund: ProjectRefund,
  run: RunState,
  paid: { totalMinor: bigint; currency?: string },
  now: Date,
): string {
  const all = formatMoney(paid.totalMinor, paid.currency);
  switch (refund.why) {
    case "NOT_STARTED": {
      const kickoff = run.mentorKickoffAt && run.mentorKickoffAt > now ? run.mentorKickoffAt : null;
      const until = kickoff
        ? `your kickoff on ${formatIstDateTime(kickoff)}`
        : "your project starts, at the kickoff";
      return `If you ask now, you get back everything you paid for this project: ${all}. That is so until ${until}. After that it is half, until your mentor gives the first review.`;
    }
    case "MENTOR_MISSED_KICKOFF":
      return `If you ask now, you get back everything you paid for this project: ${all}. Your mentor missed the kickoff, so that is so until a new kickoff has been held.`;
    case "NO_MENTOR":
      return `If you ask now, you get back everything you paid for this project: ${all}. You have had no mentor for ${MENTOR_VACANCY_REFUND_DAYS} days or more, so that is so until a new mentor is assigned.`;
    case "NOT_REVIEWED": {
      const since = vacantSince(run);
      return [
        `If you ask now, you get back half of what you paid for this project: ${formatMoney(refundMinor(refund, paid.totalMinor), paid.currency)} of ${all}. That is so until your mentor gives the first review. After that you get nothing back, unless we fail to deliver.`,
        since
          ? `If you still have no mentor on ${formatIstDate(new Date(since.getTime() + MENTOR_VACANCY_REFUND_DAYS * DAY_MS))}, you can ask for everything.`
          : "If your mentor did not come to the kickoff, contact support before you ask: once that is on record, you can ask for everything.",
      ].join(" ");
    }
    case "REVIEWED":
      return `You can't get money back for this project now, because your mentor has given the first review. If you have no mentor for ${MENTOR_VACANCY_REFUND_DAYS} days, you can ask for everything.`;
    case "OVER":
      return "This project is over, so it can't be refunded.";
  }
}
