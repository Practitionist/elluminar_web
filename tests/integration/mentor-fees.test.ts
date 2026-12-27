import { describe, expect, it } from "vitest";

import { assignMentorToRun } from "@/actions/mentor";
import { finalizeProjectRun, reviewStepSubmission } from "@/actions/project-work";
import { db } from "@/lib/db";

import {
  createLedgerAccount,
  createProjectRun,
  createTenant,
  createUser,
  handInForFinal,
  payableBalance,
  scoreAll,
  workShown,
  TEST_FEES,
} from "./support/fixtures";
import { actAs } from "./support/session";

/** Mentors earn a fixed fee per completed review, whatever the verdict, paid by the platform. */

async function run(opts: Partial<Parameters<typeof createProjectRun>[0]> = {}) {
  const { tenant } = await createTenant();
  const learner = await createUser();
  // ADMIN_GRANT: no order, so there is no sale the fee could be charged to.
  const ctx = await createProjectRun({ organizationId: tenant.id, learnerId: learner.id, ...opts });
  return { tenant, learner, ...ctx };
}

const decide = async (projectRunId: string, decision: "PASS" | "FAIL") =>
  finalizeProjectRun({
    projectRunId,
    decision,
    summary: "Reviewed every milestone against the rubric.",
    scores: await scoreAll(projectRunId, 60),
    stepSubmissionIds: await workShown(projectRunId),
  });

const fees = () =>
  db.ledgerTransaction.findMany({
    where: { kind: "MENTOR_FEE" },
    include: { entries: { include: { account: true } }, projectReview: true },
  });

describe("the fee of a completed review", () => {
  it.each(["PASS", "FAIL"] as const)("is paid on %s, from platform revenue", async (decision) => {
    const ctx = await run();
    await handInForFinal(ctx);
    const seller = await createLedgerAccount("EARNINGS_PAYABLE", { organizationId: ctx.tenant.id });
    actAs(ctx.mentor);
    expect((await decide(ctx.projectRun.id, decision))?.serverError).toBeUndefined();

    const [fee, ...rest] = await fees();
    expect(rest).toEqual([]);
    expect(fee!.projectReview).toMatchObject({ kind: "MENTOR_FINAL", decision });
    const debit = fee!.entries.find((e) => e.direction === "DEBIT")!;
    const credit = fee!.entries.find((e) => e.direction === "CREDIT")!;
    expect(debit).toMatchObject({ amountMinor: TEST_FEES.finalFeeMinor });
    expect(debit.account.kind).toBe("PLATFORM_REVENUE");
    expect(credit.account.mentorProfileId).toBe(ctx.profile.id);
    expect(await payableBalance(credit.accountId)).toBe(TEST_FEES.finalFeeMinor);
    expect(await payableBalance(seller.id)).toBe(0n);
  });

  it("is paid once per checkpoint, also when changes are requested or it is sent twice", async () => {
    const ctx = await run();
    await db.projectRun.update({
      where: { id: ctx.projectRun.id },
      data: { status: "IN_REVIEW" },
    });
    const submission = await db.stepSubmission.create({
      data: {
        projectRunId: ctx.projectRun.id,
        projectVersionId: ctx.version.id,
        projectStepId: ctx.projectStep.id,
        status: "IN_REVIEW",
      },
    });
    const review = await db.projectReview.create({
      data: {
        projectRunId: ctx.projectRun.id,
        stepSubmissionId: submission.id,
        kind: "MENTOR_CHECKPOINT",
      },
    });
    actAs(ctx.mentor);
    const send = () =>
      reviewStepSubmission({
        projectReviewId: review.id,
        decision: "CHANGES_REQUESTED",
        summary: "Please rework the second part.",
        minutesSpent: 25,
      });
    const results = await Promise.all([send(), send()]);
    expect(results.filter((r) => r?.serverError)).toHaveLength(1);
    expect(await db.projectReview.findUniqueOrThrow({ where: { id: review.id } })).toMatchObject({
      status: "COMPLETED",
      minutesSpent: 25,
      mentorAssignmentId: ctx.assignment.id,
    });
    const posted = await fees();
    expect(posted).toHaveLength(1);
    expect(posted[0]!.entries[0]!.amountMinor).toBe(TEST_FEES.checkpointFeeMinor);
  });

  it("is the fee agreed at assignment, not today's rate", async () => {
    const ctx = await run();
    await db.mentorFeeRate.updateMany({ data: { amountMinor: 1n } });
    actAs(ctx.mentor);
    await decide(ctx.projectRun.id, "FAIL");
    expect((await fees())[0]!.entries[0]!.amountMinor).toBe(TEST_FEES.finalFeeMinor);
  });
});

describe("assigning a mentor", () => {
  async function assign(tier: "SPRINT" | "CAPSTONE") {
    const ctx = await run({ tier, run: { status: "PENDING_KICKOFF" } });
    await db.mentorAssignment.updateMany({ data: { unassignedAt: new Date() } });
    actAs(await createUser({ role: "admin" }));
    const result = await assignMentorToRun({
      projectRunId: ctx.projectRun.id,
      mentorProfileId: ctx.profile.id,
      kickoffAt: new Date(Date.now() + 86_400_000),
    });
    const assignment = await db.mentorAssignment.findFirst({
      where: { projectRunId: ctx.projectRun.id, unassignedAt: null },
    });
    return { ctx, result, assignment };
  }

  it("stops, naming the rate, when one the project needs is missing", async () => {
    await db.mentorFeeRate.delete({
      where: { tier_reviewKind: { tier: "CAPSTONE", reviewKind: "DEFENSE" } },
    });
    const { ctx, result, assignment } = await assign("CAPSTONE");
    expect(result?.serverError).toContain("No mentor fee is set for CAPSTONE projects: DEFENSE");
    expect(assignment).toBeNull();
    expect(
      (await db.projectRun.findUniqueOrThrow({ where: { id: ctx.projectRun.id } })).status,
    ).toBe("PENDING_KICKOFF");
  });

  it("needs no defense rate for a Sprint", async () => {
    await db.mentorFeeRate.deleteMany({ where: { reviewKind: "DEFENSE" } });
    const { result, assignment } = await assign("SPRINT");
    expect(result?.serverError).toBeUndefined();
    expect(assignment).toMatchObject({
      checkpointFeeMinor: TEST_FEES.checkpointFeeMinor,
      finalFeeMinor: TEST_FEES.finalFeeMinor,
      defenseFeeMinor: null,
    });
  });
});

describe("a required defense", () => {
  async function withDefense(decision: "PASS" | "FAIL") {
    const ctx = await run({ tier: "CAPSTONE", defenseRequired: true });
    await handInForFinal(ctx);
    /** A call that was held, after the one before it, and what the mentor decided about it. */
    const record = async (d: "PASS" | "FAIL", supersedes?: { id: string; liveSessionId: string | null }) => {
      const call = await db.liveSession.create({
        data: {
          organizationId: ctx.tenant.id,
          purpose: "DEFENSE",
          projectRunId: ctx.projectRun.id,
          mentorAssignmentId: ctx.assignment.id,
          replacesSessionId: supersedes?.liveSessionId,
          title: "Defense",
          scheduledStartAt: new Date(Date.now() - 7_200_000),
          scheduledEndAt: new Date(Date.now() - 3_600_000),
          joinUrl: "https://meet.example.test/d",
          hostId: ctx.mentor.id,
          status: "ENDED",
          outcome: "HELD",
          outcomeAt: new Date(),
          outcomeById: ctx.mentor.id,
        },
      });
      return db.projectReview.create({
        data: {
          projectRunId: ctx.projectRun.id,
          kind: "DEFENSE",
          reviewerId: ctx.mentor.id,
          mentorAssignmentId: ctx.assignment.id,
          liveSessionId: call.id,
          supersedesReviewId: supersedes?.id,
          status: "COMPLETED",
          decision: d,
          summary: "What the student could explain, and what not.",
          completedAt: new Date(),
        },
      });
    };
    const defense = await record(decision);
    actAs(ctx.mentor);
    return { ctx, defense, record };
  }

  it("must currently stand at PASS: a failed one blocks, and a passed repeat unblocks", async () => {
    const { ctx, defense, record } = await withDefense("FAIL");
    expect((await decide(ctx.projectRun.id, "PASS"))?.serverError).toContain("live defense");
    await record("PASS", defense);
    expect((await decide(ctx.projectRun.id, "PASS"))?.serverError).toBeUndefined();
  });

  it("a pass that was replaced no longer counts", async () => {
    const { ctx, defense, record } = await withDefense("PASS");
    await record("FAIL", defense);
    expect((await decide(ctx.projectRun.id, "PASS"))?.serverError).toContain("live defense");
  });
});
