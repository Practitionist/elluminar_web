// Projects that end with a live defense, in the states that are photographed (scripts/ci/screenshots.ts): one whose mentor
// has to plan it, one whose call began 20 minutes ago, and one that is repeated after a FAIL. Nobody can buy such a project
// yet (LIVE_DEFENSE_AVAILABLE), so these are staff grants. Like `seedScreenStates`, each is written once per student.

import type { PrismaClient } from "../../src/generated/prisma/client";
import type { SeedCommercials } from "./commercial";
import {
  daysAgo,
  daysFromNow,
  ensureLedgerAccount,
  ensureUser,
  postLedger,
  SEED_EMAIL_DOMAIN,
} from "./helpers";

const HOUR = 3_600_000;
/** Never followed: the screenshots only show the button that leads to it. */
const MEETING_LINK = "https://meet.google.com/abc-defg-hij";

type Call = { startsAt: Date; failed?: true };

export async function seedDefenseStates(
  db: PrismaClient,
  commercials: SeedCommercials,
  input: { mentorProfileId: string; mentorUserId: string; adminId: string },
) {
  const project = await db.project.findFirst({
    where: { defenseRequired: true, product: { publishedVersionId: { not: null } } },
    orderBy: { createdAt: "asc" },
    include: {
      product: {
        select: {
          title: true,
          publishedVersion: { include: { steps: { orderBy: { position: "asc" } } } },
        },
      },
    },
  });
  const version = project?.product.publishedVersion;
  if (!project || !version) return;
  const feeOf = (reviewKind: "MENTOR_CHECKPOINT" | "MENTOR_FINAL" | "DEFENSE") =>
    commercials.mentorFees.find((f) => f.tier === project.tier && f.reviewKind === reviewKind)!
      .amountMinor;

  const ensureRun = async (local: string, name: string, calls: Call[]) => {
    const student = await ensureUser(db, `${local}@${SEED_EMAIL_DOMAIN}`, `${name} (demo learner)`);
    if (await db.projectRun.findFirst({ where: { userId: student.id, projectId: project.id } })) return;
    await db.$transaction(async (tx) => {
      const run = await tx.projectRun.create({
        data: {
          projectVersionId: version.id,
          sellerOrganizationId: project.organizationId,
          projectId: project.id,
          userId: student.id,
          source: "ADMIN_GRANT",
          status: "IN_PROGRESS",
          startedAt: daysAgo(21),
          mentorKickoffAt: daysAgo(20),
          kickoffOutcome: "HELD",
          dueAt: daysFromNow(9),
          finalMarkingDueAt: daysFromNow(calls.length > 0 ? 5 : 2),
        },
      });
      const assignment = await tx.mentorAssignment.create({
        data: {
          projectRunId: run.id,
          mentorProfileId: input.mentorProfileId,
          assignedById: input.adminId,
          assignedAt: daysAgo(21),
          checkpointFeeMinor: feeOf("MENTOR_CHECKPOINT"),
          finalFeeMinor: feeOf("MENTOR_FINAL"),
          defenseFeeMinor: feeOf("DEFENSE"),
          kickoffUrl: MEETING_LINK,
        },
      });
      const marked: Array<{ stepSubmissionId: string }> = [];
      for (const step of version.steps) {
        const { id } = await tx.stepSubmission.create({
          data: {
            projectRunId: run.id,
            projectVersionId: version.id,
            projectStepId: step.id,
            status: "SUBMITTED",
            submittedAt: daysAgo(5),
            repoUrl: "https://example.test/collaborative-editor",
            notes: "Two people can edit the same paragraph. The README says how conflicts are solved.",
          },
        });
        if (step.isReviewCheckpoint) marked.push({ stepSubmissionId: id });
      }
      let replacesSessionId: string | null = null;
      for (const { startsAt, failed } of calls) {
        const call: { id: string } = await tx.liveSession.create({
          data: {
            organizationId: project.organizationId,
            purpose: "DEFENSE",
            projectRunId: run.id,
            mentorAssignmentId: assignment.id,
            hostId: input.mentorUserId,
            title: `Live defense: ${project.product.title}`,
            scheduledStartAt: startsAt,
            scheduledEndAt: new Date(startsAt.getTime() + HOUR),
            joinUrl: MEETING_LINK,
            replacesSessionId,
            ...(failed && {
              status: "ENDED",
              outcome: "HELD",
              outcomeAt: new Date(startsAt.getTime() + HOUR),
              outcomeById: input.mentorUserId,
            }),
          },
          select: { id: true },
        });
        replacesSessionId = call.id;
        if (!failed) continue;
        // The hand-ins go in before the review completes: a completed review is final.
        const review = await tx.projectReview.create({
          data: {
            projectRunId: run.id,
            mentorAssignmentId: assignment.id,
            kind: "DEFENSE",
            reviewerId: input.mentorUserId,
            liveSessionId: call.id,
            reviewedWork: { create: marked },
          },
        });
        await tx.projectReview.update({
          where: { id: review.id },
          data: {
            status: "COMPLETED",
            decision: "FAIL",
            minutesSpent: 45,
            summary:
              "The demo worked. You could not explain what happens when two people edit while one of them is offline, " +
              "which is the heart of this project. Read your own conflict code again and bring an example.",
            completedAt: new Date(startsAt.getTime() + HOUR),
          },
        });
        const fee = feeOf("DEFENSE");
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
      }
    });
  };

  await ensureRun("defense-plan", "Ishita", []);
  await ensureRun("defense-now", "Rohit", [{ startsAt: new Date(Date.now() - HOUR / 3) }]);
  await ensureRun("defense-repeat", "Zoya", [{ startsAt: daysAgo(3), failed: true }, { startsAt: daysFromNow(2) }]);
}
