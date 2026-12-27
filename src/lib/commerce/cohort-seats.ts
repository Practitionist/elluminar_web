import type { Prisma } from "@/generated/prisma/client";
import type { CohortStatus } from "@/generated/prisma/enums";

/**
 * When a seat in a cohort is for sale, and what state a cohort is in: the only place that says so, for the course page, the
 * cart, the checkout, "Notify me" and the studio (pure, unit-testable).
 *
 * The checkout asks under the cohort's lock BEFORE a payment order is created. Fulfilment runs after money has moved: a
 * payment that began in time is honoured, unless the cohort was cancelled (`offSaleItemWhere`).
 */

type CohortDates = { status: CohortStatus; startsAt: Date; endsAt: Date | null };

/**
 * The status that people see. DRAFT and CANCELLED are decisions and are stored; whether an open cohort has started or is
 * over follows from its dates at the moment of asking, so no job and no button can be late with it. Without an end date a
 * cohort is never over by itself.
 */
export function cohortStatusAt({ status, startsAt, endsAt }: CohortDates, now = new Date()): CohortStatus {
  if (status !== "OPEN" && status !== "RUNNING") return status;
  if (endsAt && endsAt <= now) return "COMPLETED";
  return startsAt <= now ? "RUNNING" : status;
}

export type CohortSeatState = {
  status: CohortStatus;
  capacity: number | null;
  taken: number;
  startsAt: Date;
  /** The end of the last day to join. Null: until it starts. */
  enrollmentClosesAt: Date | null;
  now?: Date;
};

export type CohortSeatBlock = "not-open" | "closed" | "full" | null;

/** Whether nobody can join any more, whatever is free. A cohort that has started is closed, whatever its last day says. */
export function cohortSaleBlocker(
  state: Pick<CohortSeatState, "status" | "startsAt" | "enrollmentClosesAt" | "now">,
): Exclude<CohortSeatBlock, "full"> {
  const now = state.now ?? new Date();
  if (state.status !== "OPEN") return "not-open";
  if (now >= state.startsAt) return "closed";
  if (state.enrollmentClosesAt && now > state.enrollmentClosesAt) return "closed";
  return null;
}

/** The reason a seat can't be sold, or null when it can. */
export function cohortSeatBlocker(state: CohortSeatState): CohortSeatBlock {
  const closed = cohortSaleBlocker(state);
  if (closed) return closed;
  // A null capacity means uncapped, not zero.
  if (state.capacity != null && state.taken >= state.capacity) return "full";
  return null;
}

/** `cohortSaleBlocker` as a query: cohorts that can still be joined, if a seat is free. */
export const cohortOnSaleWhere = (now = new Date()) =>
  ({
    status: "OPEN",
    startsAt: { gt: now },
    OR: [{ enrollmentClosesAt: null }, { enrollmentClosesAt: { gte: now } }],
  }) satisfies Prisma.CohortWhereInput;

/** What a buyer reads when a cohort can't be joined any more. */
export const cohortClosedMessage = (name: string, blocked: "not-open" | "closed") =>
  blocked === "closed" ? `Enrolment for ${name} has closed.` : `Enrolment for ${name} isn't open.`;
