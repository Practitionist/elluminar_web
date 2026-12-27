import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { CallOutcome, KickoffOutcome } from "@/generated/prisma/enums";
import { KICKOFF_MS } from "@/lib/calendar";
import { ActionError } from "@/lib/safe-action";

/**
 * The calls of a project with its mentor, as rows of `LiveSession`: one for each time that was planned. A row never moves;
 * another time or another mentor is a new row that names the one before it, so the rows of a project and purpose are one
 * chain. The caller holds the run's lock (`lockRun`) for everything here. Why: ADR 0040.
 *
 * For a kickoff the columns on `ProjectRun` and `MentorAssignment.kickoffUrl` say the same, because the refund rules, the
 * due dates and the pages read them. Whoever changes one changes the other in the same transaction.
 */

type Tx = Prisma.TransactionClient;
type CallPurpose = "KICKOFF" | "DEFENSE";

export const callSelect = {
  id: true,
  scheduledStartAt: true,
  mentorAssignmentId: true,
  outcome: true,
  replacesSessionId: true,
} satisfies Prisma.LiveSessionSelect;

export type Call = Prisma.LiveSessionGetPayload<{ select: typeof callSelect }>;

/** The calls in the order in which they were planned. */
export function inOrder<C extends Pick<Call, "id" | "replacesSessionId">>(calls: C[]): C[] {
  const after = new Map(calls.map((call) => [call.replacesSessionId, call]));
  const chain: C[] = [];
  for (let next = after.get(null); next; next = after.get(next.id)) chain.push(next);
  return chain;
}

/** The call that is planned: nobody said yet what became of it, also when its time has passed. */
export const plannedCall = <C extends Pick<Call, "outcome">>(calls: C[]): C | undefined =>
  calls.find((call) => call.outcome === null);

/** The call that counts: the planned one, or else the last one that was reported on. */
export const currentCall = <C extends Pick<Call, "outcome">>(calls: C[]): C | undefined =>
  calls.findLast((call) => call.outcome !== "MOVED" && call.outcome !== "CANCELLED");

export const callsWith = <C extends Pick<Call, "outcome">>(calls: C[], outcome: CallOutcome): C[] =>
  calls.filter((call) => call.outcome === outcome);

export const loadCalls = async (tx: Pick<Tx, "liveSession">, projectRunId: string, purpose: CallPurpose) =>
  inOrder(
    await tx.liveSession.findMany({
      where: { projectRunId, purpose, mentorAssignmentId: { not: null } },
      select: callSelect,
    }),
  );

type RunRef = {
  id: string;
  sellerOrganizationId: string;
  project: { product: { title: string } };
};

const CALL_TITLES = { KICKOFF: "Kickoff", DEFENSE: "Live defense" } as const;

/** Whose call it is: the assignment, its mentor, and the link they gave for it. */
type Host = { id: string; joinUrl: string | null; mentorProfile: { userId: string } };

const callData = (run: RunRef, purpose: CallPurpose, startsAt: Date, host: Host) => ({
  organizationId: run.sellerOrganizationId,
  purpose,
  projectRunId: run.id,
  mentorAssignmentId: host.id,
  hostId: host.mentorProfile.userId,
  title: `${CALL_TITLES[purpose]}: ${run.project.product.title}`,
  scheduledStartAt: startsAt,
  scheduledEndAt: new Date(startsAt.getTime() + KICKOFF_MS),
  joinUrl: host.joinUrl,
});

const statusOf = (outcome: CallOutcome) => (outcome === "HELD" ? "ENDED" : "CANCELLED");

/** Says what became of a call, or corrects a report on it. Refused when someone else said something meanwhile. */
export async function setOutcome(
  tx: Tx,
  call: Pick<Call, "id" | "outcome">,
  outcome: CallOutcome,
  by: { userId: string; at: Date },
) {
  const { count } = await tx.liveSession.updateMany({
    where: { id: call.id, outcome: call.outcome },
    data: { outcome, outcomeAt: by.at, outcomeById: by.userId, status: statusOf(outcome) },
  });
  if (count !== 1) throw new ActionError("The project changed meanwhile. Reload and retry.");
}

/** Plans a call, in place of the planned one if there is one. `calls`: the chain so far. */
export async function planCall(
  tx: Tx,
  run: RunRef,
  purpose: CallPurpose,
  calls: Call[],
  plan: { startsAt: Date; host: Host },
  by: { userId: string; at: Date },
) {
  const planned = plannedCall(calls);
  if (planned) await setOutcome(tx, planned, "MOVED", by);
  return tx.liveSession.create({
    data: { ...callData(run, purpose, plan.startsAt, plan.host), replacesSessionId: calls.at(-1)?.id },
    select: { id: true },
  });
}

/**
 * The run's kickoffs, before something changes about them. A run whose columns were written without rows (demo data)
 * gets its rows here first, with the mentor who was on it at each time; a report is put down as theirs. One that never had
 * a mentor has no calls.
 */
export async function kickoffCalls(
  tx: Tx,
  run: RunRef & {
    mentorKickoffAt: Date | null;
    kickoffOutcome: KickoffOutcome | null;
    mentorMissedKickoffAt: Date | null;
    studentMissedKickoffAt: Date | null;
  },
): Promise<Call[]> {
  const calls = await loadCalls(tx, run.id, "KICKOFF");
  if (calls.length > 0) return calls;
  const missed = [
    { at: run.mentorMissedKickoffAt, outcome: "MENTOR_ABSENT" as const },
    { at: run.studentMissedKickoffAt, outcome: "STUDENT_ABSENT" as const },
  ].flatMap(({ at, outcome }) => (at ? [{ at, outcome }] : []));
  const known = [
    ...missed.sort((a, b) => a.at.getTime() - b.at.getTime()),
    ...(run.mentorKickoffAt ? [{ at: run.mentorKickoffAt, outcome: run.kickoffOutcome }] : []),
  ];
  if (known.length === 0) return [];
  const mentors = await tx.mentorAssignment.findMany({
    where: { projectRunId: run.id, role: "PRIMARY" },
    orderBy: { assignedAt: "asc" },
    select: { id: true, assignedAt: true, kickoffUrl: true, mentorProfile: { select: { userId: true } } },
  });
  if (mentors.length === 0) return [];
  let replacesSessionId: string | null = null;
  for (const { at, outcome } of known) {
    const host = mentors.findLast((m) => m.assignedAt <= at) ?? mentors[0]!;
    const { id }: { id: string } = await tx.liveSession.create({
      data: {
        ...callData(run, "KICKOFF", at, { ...host, joinUrl: host.kickoffUrl }),
        replacesSessionId,
        ...(outcome && {
          outcome,
          outcomeAt: at,
          outcomeById: host.mentorProfile.userId,
          status: statusOf(outcome),
        }),
      },
      select: { id: true },
    });
    replacesSessionId = id;
  }
  return loadCalls(tx, run.id, "KICKOFF");
}
