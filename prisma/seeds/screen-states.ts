// Project runs in the states that are photographed (scripts/ci/screenshots.ts): a kickoff about to start and one
// still ahead, a step waiting for review, a late review, a project past its due date, a failed one under appeal,
// and the certificate of the passed one. All dates count from the moment of seeding, so the kickoff that is
// about to start is open to join from then for about an hour.
//
// Each run is written in one database transaction and found by its student, so a second run of the seed skips it and
// its dates stay as they were. For a class and a kickoff that can be joined now, seed an empty database.

import type { Prisma, PrismaClient } from "../../src/generated/prisma/client";
import type { SeedCommercials } from "./commercial";
import {
  daysAgo,
  daysFromNow,
  ensureLedgerAccount,
  ensureUser,
  postLedger,
  SEED_EMAIL_DOMAIN,
} from "./helpers";

const minutesFromNow = (n: number) => new Date(Date.now() + n * 60_000);
/** Never followed: the screenshots only show the button that leads to it. */
const MEETING_LINK = "https://meet.google.com/abc-defg-hij";

type Input = {
  projectId: string;
  mentorProfileId: string;
  mentorUserId: string;
  adminId: string;
  /** The learner whose bought project is already marked PASSED and has no certificate yet. */
  passedUserId: string;
};

export async function seedScreenStates(
  db: PrismaClient,
  commercials: SeedCommercials,
  input: Input,
) {
  const project = await db.project.findUniqueOrThrow({
    where: { id: input.projectId },
    include: {
      organization: { select: { displayName: true } },
      product: {
        select: {
          title: true,
          publishedVersion: { include: { steps: { orderBy: { position: "asc" } } } },
        },
      },
    },
  });
  const version = project.product.publishedVersion!;
  const { steps } = version;
  const [firstStep] = steps;
  const criteria = await db.rubricCriterion.findMany({ where: { rubricId: version.rubricId } });
  const feeOf = (reviewKind: "MENTOR_CHECKPOINT" | "MENTOR_FINAL") =>
    commercials.mentorFees.find((f) => f.tier === project.tier && f.reviewKind === reviewKind)!
      .amountMinor;

  const handIn = (
    tx: Prisma.TransactionClient,
    projectRunId: string,
    projectStepId: string,
    status: "SUBMITTED" | "IN_REVIEW",
    submittedAt: Date,
  ) =>
    tx.stepSubmission.create({
      data: {
        projectRunId,
        projectVersionId: version.id,
        projectStepId,
        status,
        submittedAt,
        repoUrl: "https://example.test/rate-limited-api",
        notes: "A token bucket for each key, kept in Redis. The load test is in the README.",
      },
    });

  /** A run with its mentor, unless this student already has one. */
  const ensureRun = async (
    local: string,
    name: string,
    data: Pick<
      Prisma.ProjectRunUncheckedCreateInput,
      | "status"
      | "mentorKickoffAt"
      | "kickoffOutcome"
      | "startedAt"
      | "dueAt"
      | "completedAt"
      | "finalScoreBps"
    >,
    fill?: (
      tx: Prisma.TransactionClient,
      run: { id: string; assignmentId: string },
    ) => Promise<void>,
  ) => {
    const student = await ensureUser(db, `${local}@${SEED_EMAIL_DOMAIN}`, `${name} (demo learner)`);
    if (
      await db.projectRun.findFirst({ where: { userId: student.id, projectId: project.id } })
    )
      return;
    await db.$transaction(async (tx) => {
      const run = await tx.projectRun.create({
        data: {
          projectVersionId: version.id,
          ...data,
          sellerOrganizationId: project.organizationId,
          projectId: project.id,
          userId: student.id,
          source: "ADMIN_GRANT",
        },
      });
      const assignment = await tx.mentorAssignment.create({
        data: {
          projectRunId: run.id,
          mentorProfileId: input.mentorProfileId,
          assignedById: input.adminId,
          assignedAt: data.startedAt ?? new Date(),
          checkpointFeeMinor: feeOf("MENTOR_CHECKPOINT"),
          finalFeeMinor: feeOf("MENTOR_FINAL"),
          kickoffUrl: MEETING_LINK,
        },
      });
      await fill?.(tx, { id: run.id, assignmentId: assignment.id });
    });
  };

  /** A started project whose kickoff was held this many days ago. */
  const held = (kickoffDaysAgo: number) => ({
    startedAt: daysAgo(kickoffDaysAgo + 1),
    mentorKickoffAt: daysAgo(kickoffDaysAgo),
    kickoffOutcome: "HELD" as const,
  });

  await ensureRun("kickoff-now", "Kavya", {
    status: "IN_PROGRESS",
    startedAt: daysAgo(1),
    mentorKickoffAt: minutesFromNow(12),
    dueAt: daysFromNow(14),
  });
  await ensureRun("kickoff-later", "Farhan", {
    status: "IN_PROGRESS",
    startedAt: daysAgo(1),
    mentorKickoffAt: daysFromNow(3),
    dueAt: daysFromNow(17),
  });

  const waitingForReview = (submittedAt: Date, dueAt: Date) =>
    async function (tx: Prisma.TransactionClient, run: { id: string; assignmentId: string }) {
      const submission = await handIn(tx, run.id, firstStep.id, "IN_REVIEW", submittedAt);
      await tx.projectReview.create({
        data: {
          projectRunId: run.id,
          stepSubmissionId: submission.id,
          mentorAssignmentId: run.assignmentId,
          reviewerId: input.mentorUserId,
          kind: "MENTOR_CHECKPOINT",
          dueAt: dueAt,
        },
      });
    };
  await ensureRun(
    "review-waiting",
    "Divya",
    { ...held(6), status: "IN_REVIEW", dueAt: daysFromNow(8) },
    waitingForReview(daysAgo(1), daysFromNow(2)),
  );
  await ensureRun(
    "review-late",
    "Harsh",
    { ...held(12), status: "IN_REVIEW", dueAt: daysFromNow(3) },
    waitingForReview(daysAgo(9), daysAgo(6)),
  );
  await ensureRun("overdue", "Sana", { ...held(18), status: "IN_PROGRESS", dueAt: daysAgo(4) });

  await ensureRun(
    "appeal",
    "Nikhil",
    {
      ...held(16),
      status: "FAILED",
      dueAt: daysAgo(3),
      completedAt: daysAgo(2),
      finalScoreBps: 4200,
    },
    async (tx, run) => {
      const marked: Array<{ stepSubmissionId: string }> = [];
      for (const step of steps) {
        const { id } = await handIn(tx, run.id, step.id, "SUBMITTED", daysAgo(4));
        if (step.isReviewCheckpoint) marked.push({ stepSubmissionId: id });
      }
      // The scores and the hand-ins go in before the review completes: a completed review is final.
      const review = await tx.projectReview.create({
        data: {
          projectRunId: run.id,
          mentorAssignmentId: run.assignmentId,
          kind: "MENTOR_FINAL",
          reviewerId: input.mentorUserId,
          rubricScores: {
            create: criteria.map((c) => ({ rubricCriterionId: c.id, scoreBps: 4200 })),
          },
          reviewedWork: { create: marked },
        },
      });
      await tx.projectReview.update({
        where: { id: review.id },
        data: {
          status: "COMPLETED",
          decision: "FAIL",
          overallScoreBps: 4200,
          minutesSpent: 40,
          summary: "The limiter lets a burst through, and the load test does not show the limit.",
          completedAt: daysAgo(2),
        },
      });
      await tx.verdictAppeal.create({
        data: {
          projectReviewId: review.id,
          reason:
            "The burst is allowed on purpose: my write-up explains the bucket size, and the second " +
            "graph shows the limit holding. Please have it marked once more.",
        },
      });
      const fee = feeOf("MENTOR_FINAL");
      const revenue = await ensureLedgerAccount(tx, "PLATFORM_REVENUE");
      const earnings = await ensureLedgerAccount(tx, "EARNINGS_PAYABLE", {
        mentorProfileId: input.mentorProfileId,
      });
      await postLedger(
        tx,
        {
          kind: "MENTOR_FEE",
          idempotencyKey: `mentor-fee:${review.id}`,
          projectRunId: run.id,
          projectReviewId: review.id,
        },
        [
          { accountId: revenue.id, direction: "DEBIT", amountMinor: fee },
          { accountId: earnings.id, direction: "CREDIT", amountMinor: fee },
        ],
      );
    },
  );

  // ── The passed project: its hand-ins and its certificate ────────────
  const passed = await db.projectRun.findFirstOrThrow({
    where: { userId: input.passedUserId, projectId: project.id, status: "PASSED" },
    include: { user: { select: { name: true } } },
  });
  if (!(await db.stepSubmission.findFirst({ where: { projectRunId: passed.id } }))) {
    await db.$transaction(async (tx) => {
      for (const step of steps) await handIn(tx, passed.id, step.id, "SUBMITTED", daysAgo(2));
    });
  }
  if (!(await db.credential.findFirst({ where: { projectRunId: passed.id } }))) {
    await db.credential.create({
      data: {
        userId: passed.userId,
        kind: "PROJECT",
        projectRunId: passed.id,
        holderName: passed.user.name,
        title: project.product.title,
        issuerName: project.organization.displayName,
        grade: "86%",
        verificationCode: "PRJ2-DEMA-7KXW",
        // Older than the programme certificate, which stays the latest one.
        issuedAt: daysAgo(1),
      },
    });
  }
}
