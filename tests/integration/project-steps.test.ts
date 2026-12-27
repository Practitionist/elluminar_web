import { describe, expect, it } from "vitest";

import { confirmCheckout, createCheckout } from "@/actions/checkout";
import { grantReviewRound, replaceMentor } from "@/actions/mentor";
import { takeOffline } from "@/actions/moderation";
import {
  finalizeProjectRun,
  reviewStepSubmission,
  submitStep,
} from "@/actions/project-work";
import {
  reviewProject,
  saveMarkingGuide,
  saveProjectBrief,
  saveProjectSteps,
  setProjectPrice,
  submitProjectForReview,
  updateProjectBasics,
} from "@/actions/projects";
import { bulkEnrollSeats } from "@/actions/program";
import { decideRefund, requestRefund } from "@/actions/refunds";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { licencesFacingMoreReviews } from "@/lib/enterprise/project-licences";

import { deliverWebhook } from "./support/checkout";
import { databaseMessage } from "./support/database-error";
import { fakeProvider } from "./support/fake-provider";
import {
  boughtProject,
  createProjectRun,
  createTenant,
  createUser,
  createVersion,
  makePlatform,
  scoreAll,
  workShown,
  TEST_FEES,
  TEST_SETTINGS,
  withoutGuards,
} from "./support/fixtures";
import { actAs, runAs } from "./support/session";

/** Steps, self-checks, the reviews a run includes, edits while a run is active, and whose revenue it is. */

const DAY = 86_400_000;

type Bought = Awaited<ReturnType<typeof boughtProject>>;

/** A run in progress of a project with steps "M1" and "Second" for the mentor and "Own" for the student. */
async function running(
  run: Partial<Prisma.ProjectRunUncheckedCreateInput> = {},
  { includedReviews, second = false }: { includedReviews?: number; second?: boolean } = {},
) {
  const ctx = await boughtProject({
    version: {
      includedReviews,
      moreSteps: [
        { title: "Own", isReviewCheckpoint: false },
        ...(second ? [{ title: "Second", isReviewCheckpoint: true }] : []),
      ],
    },
    run: {
      status: "IN_PROGRESS",
      startedAt: new Date(Date.now() - 12 * DAY),
      mentorKickoffAt: new Date(Date.now() - 10 * DAY),
      dueAt: new Date(Date.now() + 4 * DAY),
      ...run,
    },
  });
  return { ...ctx, own: ctx.version.steps[1]!, second: ctx.version.steps[2] };
}

const submit = (ctx: Bought, projectStepId = ctx.projectStep.id, notes?: string) => {
  actAs(ctx.learner);
  return submitStep({
    projectRunId: ctx.projectRun.id,
    projectStepId,
    notes: notes ?? "Here is my work.",
  });
};
async function review(
  ctx: Bought,
  decision: "APPROVED" | "CHANGES_REQUESTED",
  mentor = ctx.mentor,
) {
  const open = await db.projectReview.findFirstOrThrow({
    where: { projectRunId: ctx.projectRun.id, status: "PENDING" },
  });
  actAs(mentor);
  const result = await reviewStepSubmission({
    projectReviewId: open.id,
    decision,
    summary: "Read it end to end against the guide.",
  });
  expect(result?.serverError).toBeUndefined();
}
const verdict = async (
  ctx: Bought,
  decision: "PASS" | "FAIL",
  mentor = ctx.mentor,
  shown?: string[],
) => {
  const scores = await scoreAll(ctx.projectRun.id, 55);
  const stepSubmissionIds = shown ?? (await workShown(ctx.projectRun.id));
  actAs(mentor);
  return finalizeProjectRun({
    projectRunId: ctx.projectRun.id,
    decision,
    summary: "Marked every step against the guide.",
    scores,
    stepSubmissionIds,
  });
};
const grant = async (ctx: Bought, extraReviews: number, seen?: "FAILED" | "IN_PROGRESS") => {
  const status = seen ?? (await reload(ctx)).status;
  actAs(ctx.admin);
  return grantReviewRound({
    projectRunId: ctx.projectRun.id,
    extraReviews,
    reopen: status === "FAILED",
  });
};
const reload = (ctx: Bought) =>
  db.projectRun.findUniqueOrThrow({ where: { id: ctx.projectRun.id } });
const reviewsOf = (ctx: Bought) =>
  db.projectReview.count({
    where: { projectRunId: ctx.projectRun.id, status: { not: "CANCELLED" } },
  });
const feesPaid = () => db.ledgerTransaction.count({ where: { kind: "MENTOR_FEE" } });
const latest = (projectStepId: string) =>
  db.stepSubmission.findFirstOrThrow({
    where: { projectStepId },
    orderBy: { attemptNo: "desc" },
  });

describe("the reviews a project includes", () => {
  it("two: one for the step, then the final marking of the fixed work", async () => {
    const ctx = await running();
    expect((await submit(ctx))?.data?.inReview).toBe(true);
    await review(ctx, "CHANGES_REQUESTED");
    expect((await submit(ctx))?.data?.inReview).toBe(false);
    expect((await latest(ctx.projectStep.id)).status).toBe("SUBMITTED");
    expect((await reload(ctx)).status).toBe("IN_PROGRESS");
    expect(await reviewsOf(ctx)).toBe(1);

    expect((await verdict(ctx, "PASS"))?.serverError).toBeUndefined();
    expect((await reload(ctx)).status).toBe("PASSED");
    expect(await reviewsOf(ctx)).toBe(2);
    expect(await feesPaid()).toBe(2);
  });

  it("the final marking is refused when it was made on work that was replaced since", async () => {
    const ctx = await running();
    await submit(ctx);
    await review(ctx, "CHANGES_REQUESTED");
    await submit(ctx, ctx.projectStep.id, "The first fix.");
    const shown = await workShown(ctx.projectRun.id);
    // It opens no review, so nothing else tells the mentor.
    expect((await submit(ctx, ctx.projectStep.id, "Something else."))?.data?.inReview).toBe(false);

    for (const decision of ["PASS", "FAIL"] as const) {
      const stale = await verdict(ctx, decision, ctx.mentor, shown);
      expect(stale?.serverError).toContain("new work after you opened this page: M1");
    }
    expect((await reload(ctx)).status).toBe("IN_PROGRESS");
    expect(await feesPaid()).toBe(1);
    expect(await db.credential.count()).toBe(0);

    expect((await verdict(ctx, "PASS"))?.serverError).toBeUndefined();
    expect(await feesPaid()).toBe(2);
  });

  it("parallel submits never open more than one, and the last one is never spent on a step", async () => {
    const ctx = await running({}, { includedReviews: 3, second: true });
    const second = ctx.second!;
    const everywhere = () =>
      Promise.all(
        [ctx.projectStep.id, second.id, ctx.projectStep.id, second.id].map((id) => submit(ctx, id)),
      );
    for (let round = 0; round < 5; round++) {
      await everywhere();
      const open = await db.projectReview.count({
        where: { projectRunId: ctx.projectRun.id, status: "PENDING" },
      });
      expect(open).toBeLessThanOrEqual(1);
      expect(await reviewsOf(ctx)).toBeLessThanOrEqual(2);
      if (open === 1) await review(ctx, "CHANGES_REQUESTED");
    }
    // Both steps had their first review; neither took the other's.
    const seen = await db.projectReview.findMany({
      where: { projectRunId: ctx.projectRun.id },
      include: { stepSubmission: true },
    });
    expect(new Set(seen.map((r) => r.stepSubmission!.projectStepId))).toEqual(
      new Set([ctx.projectStep.id, second.id]),
    );
    await submit(ctx);
    await submit(ctx, second.id);
    expect((await verdict(ctx, "PASS"))?.serverError).toBeUndefined();
    expect(await reviewsOf(ctx)).toBe(3);
    expect(await feesPaid()).toBe(3);
  });

  it("a new mentor does not start the count again", async () => {
    const ctx = await running();
    await submit(ctx);
    const user = await createUser();
    const profile = await db.mentorProfile.create({
      data: { userId: user.id, headline: "Mentor", status: "ACTIVE" },
    });
    actAs(ctx.admin);
    const replaced = await replaceMentor({
      projectRunId: ctx.projectRun.id,
      mentorProfileId: profile.id,
      reason: "UNAVAILABLE",
    });
    expect(replaced?.serverError).toBeUndefined();
    await review(ctx, "CHANGES_REQUESTED", user);
    expect((await submit(ctx))?.data?.inReview).toBe(false);
    expect(await reviewsOf(ctx)).toBe(1);
  });

  it("staff can allow one more for a step; two clicks at once allow one", async () => {
    const ctx = await running();
    expect((await grant(ctx, 0))?.serverError).toContain("No step is waiting");
    await submit(ctx);
    await review(ctx, "CHANGES_REQUESTED");
    const grants = await Promise.all([grant(ctx, 0), grant(ctx, 0)]);
    expect(grants.filter((g) => g?.serverError)).toHaveLength(1);
    expect((await reload(ctx)).extraReviews).toBe(1);
    expect(
      await db.auditLog.count({
        where: { action: "project.review_round.granted", entityId: ctx.projectRun.id },
      }),
    ).toBe(1);

    expect((await submit(ctx))?.data?.inReview).toBe(true);
    await review(ctx, "CHANGES_REQUESTED");
    expect((await submit(ctx))?.data?.inReview).toBe(false);
    expect(await reviewsOf(ctx)).toBe(2);
  });

  it("a failed final marking ends it, until staff allow one more and the work is handed in again", async () => {
    const ctx = await running();
    await submit(ctx);
    await review(ctx, "CHANGES_REQUESTED");
    await submit(ctx);
    await submit(ctx, ctx.own.id);
    expect((await verdict(ctx, "FAIL"))?.serverError).toBeUndefined();
    expect((await reload(ctx)).status).toBe("FAILED");
    expect((await submit(ctx))?.serverError).toContain("isn't accepting");
    expect((await verdict(ctx, "PASS"))?.serverError).toContain("already finalized");

    const grants = await Promise.all([grant(ctx, 0), grant(ctx, 0)]);
    expect(grants.filter((g) => g?.serverError)).toHaveLength(1);
    expect(await reload(ctx)).toMatchObject({
      status: "CHANGES_REQUESTED",
      extraReviews: 1,
      completedAt: null,
      finalScoreBps: null,
    });
    // A newer version, with another step and more reviews, is not this run's.
    await createVersion(ctx.project, {
      rubricId: ctx.rubric.id,
      includedReviews: 5,
      steps: [{ title: "Newer", isReviewCheckpoint: true }],
    });
    // The extra review is for the final marking, and only of work that was handed in again.
    expect((await verdict(ctx, "PASS"))?.serverError).toContain("not approved or handed in");
    expect((await verdict(ctx, "FAIL"))?.serverError).toContain("not finished yet");
    expect((await submit(ctx))?.data?.inReview).toBe(false);
    expect((await verdict(ctx, "PASS"))?.serverError).toBeUndefined();

    const finals = await db.projectReview.findMany({
      where: { projectRunId: ctx.projectRun.id, kind: "MENTOR_FINAL" },
      orderBy: { createdAt: "asc" },
    });
    expect(finals.map((r) => r.decision)).toEqual(["FAIL", "PASS"]);
    expect(finals[1]!.supersedesReviewId).toBe(finals[0]!.id);
    expect(await reviewsOf(ctx)).toBe(3);
    expect(await feesPaid()).toBe(3);
  });

  it("a run opened again long after its due date cannot be failed again at once", async () => {
    const ctx = await running();
    await submit(ctx);
    await review(ctx, "CHANGES_REQUESTED");
    await db.projectRun.update({
      where: { id: ctx.projectRun.id },
      data: { dueAt: new Date(Date.now() - 30 * DAY) },
    });
    expect((await verdict(ctx, "FAIL"))?.serverError).toBeUndefined();
    expect((await grant(ctx, 0))?.serverError).toBeUndefined();
    const { dueAt } = await reload(ctx);
    expect(dueAt!.getTime()).toBeGreaterThan(Date.now() + 13.9 * DAY);
    expect((await verdict(ctx, "FAIL"))?.serverError).toContain("not finished yet");
    expect(await feesPaid()).toBe(2);
  });

  it("a review allowed for a step does not open a project that has failed since", async () => {
    const ctx = await running();
    await submit(ctx);
    await review(ctx, "CHANGES_REQUESTED");
    await db.projectRun.update({
      where: { id: ctx.projectRun.id },
      data: { dueAt: new Date(Date.now() - 2 * DAY) },
    });
    expect((await verdict(ctx, "FAIL"))?.serverError).toBeUndefined();

    // A FAIL leaves the number of extra reviews as it was, so that alone does not tell.
    const late = await grant(ctx, 0, "IN_PROGRESS");
    expect(late?.serverError).toContain("gave the final marking meanwhile");
    expect(await reload(ctx)).toMatchObject({ status: "FAILED", extraReviews: 0 });
    expect((await grant(ctx, 0))?.serverError).toBeUndefined();
  });

  it("a full mentor's failed run opens only with a free place, or for another mentor", async () => {
    const ctx = await running({ status: "FAILED", completedAt: new Date() });
    const limit = (maxActiveRuns: number) =>
      db.mentorProfile.update({ where: { id: ctx.profile.id }, data: { maxActiveRuns } });
    await limit(0);
    expect((await grant(ctx, 0))?.serverError).toContain("mentor is full (0 of 0 projects)");
    expect(await reload(ctx)).toMatchObject({ status: "FAILED", extraReviews: 0 });

    actAs(ctx.admin);
    const opened = await grantReviewRound({
      projectRunId: ctx.projectRun.id,
      extraReviews: 0,
      reopen: true,
      findNewMentor: true,
    });
    expect(opened?.serverError).toBeUndefined();
    expect((await reload(ctx)).status).toBe("CHANGES_REQUESTED");
    const user = await createUser();
    const profile = await db.mentorProfile.create({
      data: { userId: user.id, headline: "Mentor", status: "ACTIVE" },
    });
    actAs(ctx.admin);
    const replaced = await replaceMentor({
      projectRunId: ctx.projectRun.id,
      mentorProfileId: profile.id,
    });
    expect(replaced?.serverError).toBeUndefined();

    const other = await running({ status: "FAILED", completedAt: new Date() });
    await db.mentorProfile.update({
      where: { id: other.profile.id },
      data: { maxActiveRuns: 1 },
    });
    expect((await grant(other, 0))?.serverError).toBeUndefined();
  });

  it("a self-check handed in as often as allowed does not promise more", async () => {
    const ctx = await running();
    await db.stepSubmission.create({
      data: {
        projectRunId: ctx.projectRun.id,
        projectVersionId: ctx.version.id,
        projectStepId: ctx.own.id,
        attemptNo: 20,
        status: "SUBMITTED",
      },
    });
    const refused = (await submit(ctx, ctx.own.id))?.serverError;
    expect(refused).toContain("What you handed in last counts");
    expect(refused).not.toContain("support");
  });

  it("a review staff allow also gives more attempts at a step", async () => {
    const ctx = await running();
    await submit(ctx);
    await review(ctx, "CHANGES_REQUESTED");
    await db.stepSubmission.create({
      data: {
        projectRunId: ctx.projectRun.id,
        projectVersionId: ctx.version.id,
        projectStepId: ctx.projectStep.id,
        attemptNo: 20,
        status: "SUBMITTED",
      },
    });
    expect((await submit(ctx))?.serverError).toContain("as often as you can");
    expect((await grant(ctx, 0))?.serverError).toBeUndefined();
    expect((await submit(ctx))?.data?.inReview).toBe(true);
  });

  it("nobody passes with nothing handed in, also when every step is a self-check", async () => {
    const ctx = await running();
    expect((await verdict(ctx, "PASS"))?.serverError).toContain("not approved or handed in");
    await withoutGuards((tx) =>
      tx.projectStep.update({
        where: { id: ctx.projectStep.id },
        data: { isReviewCheckpoint: false },
      }),
    );
    actAs(ctx.learner);
    await submitStep({ projectRunId: ctx.projectRun.id, projectStepId: ctx.own.id });
    expect((await verdict(ctx, "PASS"))?.serverError).toContain("Nothing has been handed in");
    expect((await reload(ctx)).status).toBe("IN_PROGRESS");
    await submit(ctx);
    expect((await verdict(ctx, "PASS"))?.serverError).toBeUndefined();
  });

  it("a failed project whose sale was taken back is not opened again", async () => {
    const ctx = await running({ status: "FAILED", completedAt: new Date() });
    await db.orderItem.update({
      where: { id: ctx.item.id },
      data: { fulfillmentStatus: "REFUNDED" },
    });
    expect((await grant(ctx, 0))?.serverError).toContain("refunded or has ended");
    expect((await reload(ctx)).status).toBe("FAILED");
  });
});

describe("a step the student checks alone", () => {
  it("opens no review, pays no fee and does not wait for the mentor", async () => {
    const ctx = await running();
    await submit(ctx);
    expect((await reload(ctx)).status).toBe("IN_REVIEW");
    actAs(ctx.learner);
    const ticked = await submitStep({
      projectRunId: ctx.projectRun.id,
      projectStepId: ctx.own.id,
    });
    expect(ticked?.serverError).toBeUndefined();
    expect((await latest(ctx.own.id)).status).toBe("SUBMITTED");
    // The review of the other step goes on.
    expect((await reload(ctx)).status).toBe("IN_REVIEW");
    expect(await reviewsOf(ctx)).toBe(1);
    expect(await feesPaid()).toBe(0);

    // A step for the mentor needs something to look at.
    await review(ctx, "CHANGES_REQUESTED");
    actAs(ctx.learner);
    const empty = await submitStep({
      projectRunId: ctx.projectRun.id,
      projectStepId: ctx.projectStep.id,
    });
    expect(empty?.serverError).toContain("Attach your work");
  });
});

const oneStep = (title: string, isReviewCheckpoint = true) => ({
  title,
  description: "",
  expectedWeek: null,
  isReviewCheckpoint,
  deliverables: ["repo"],
});
const criterion = (name: string, weightBps: number) => ({
  name,
  description: "",
  weightBps,
  levels: [{ label: "Meets", description: "", scoreBps: 7000 }],
});

/** The author's side of a project: its owner, signed in, and the save actions. */
async function authored(ctx: {
  tenant: { slug: string };
  owner: Parameters<typeof actAs>[0];
  project: { id: string };
}) {
  const ids = { tenantSlug: ctx.tenant.slug, projectId: ctx.project.id };
  const current = () =>
    db.product.findUniqueOrThrow({
      where: { id: ctx.project.id },
      include: { publishedVersion: true },
    });
  const newest = () =>
    db.projectVersion.findFirstOrThrow({
      where: { projectId: ctx.project.id },
      orderBy: { number: "desc" },
      include: { steps: { orderBy: { position: "asc" } } },
    });
  /** What the author's page holds. */
  const seen = async () => {
    const { id: versionId, updatedAt } = await newest();
    return { versionId, updatedAt };
  };
  return {
    ids,
    current,
    newest,
    seen,
    saveSteps: async (steps: ReturnType<typeof oneStep>[], includedReviews = 2) => {
      const input = { ...ids, seen: await seen(), includedReviews, steps };
      actAs(ctx.owner);
      return saveProjectSteps(input);
    },
    saveGuide: async (criteria: ReturnType<typeof criterion>[]) => {
      const input = { ...ids, seen: await seen(), criteria };
      actAs(ctx.owner);
      return saveMarkingGuide(input);
    },
    saveBrief: async (brief: string) => {
      const input = { ...ids, seen: await seen(), brief };
      actAs(ctx.owner);
      return saveProjectBrief(input);
    },
    send: () => {
      actAs(ctx.owner);
      return submitProjectForReview(ids);
    },
    /** What the staff page holds. */
    staffPage: async (licenceIds: string[] = []) => {
      const version = await newest();
      return {
        versionId: version.id,
        versionUpdatedAt: version.updatedAt,
        updatedAt: (await current()).updatedAt,
        licenceIds,
      };
    },
  };
}

describe("editing a project", () => {
  async function owned() {
    const { tenant, owner } = await createTenant();
    const learner = await createUser();
    const ctx = await createProjectRun({ organizationId: tenant.id, learnerId: learner.id });
    await db.price.create({
      data: { productType: "PROJECT", productId: ctx.project.id, amountMinor: 118_000n },
    });
    return { ...ctx, tenant, owner, learner };
  }

  it("keeps the approved version on sale until the next one is approved, and a run keeps its own", async () => {
    const ctx = await owned();
    const author = await authored(ctx);
    expect(
      (await author.saveSteps([oneStep("New A"), oneStep("New B")], 4))?.serverError,
    ).toBeUndefined();
    expect((await author.saveGuide([criterion("New", 10_000)]))?.serverError).toBeUndefined();
    // Both saves went into one draft.
    const draft = await author.newest();
    expect(draft).toMatchObject({ number: 2, includedReviews: 4, approvedAt: null, brief: "The brief" });
    expect(draft.steps.map((s) => s.title)).toEqual(["New A", "New B"]);
    expect(await author.current()).toMatchObject({
      status: "PUBLISHED",
      publishedVersionId: ctx.version.id,
    });
    expect(
      await db.projectVersion.findUniqueOrThrow({
        where: { id: ctx.version.id },
        include: { steps: true },
      }),
    ).toEqual(ctx.version);

    // The run goes on with its own step, and a step of another version is not part of it.
    const hand = (projectStepId: string) => {
      actAs(ctx.learner);
      return submitStep({ projectRunId: ctx.projectRun.id, projectStepId, notes: "Work" });
    };
    expect((await hand(draft.steps[0]!.id))?.serverError).toBe("Step not found.");
    expect((await hand(ctx.projectStep.id))?.data?.inReview).toBe(true);

    const admin = await createUser({ role: "admin" });
    const decide = async (
      decision: "PUBLISHED" | "DRAFT",
      seen?: Awaited<ReturnType<typeof author.staffPage>>,
    ) => {
      seen ??= await author.staffPage();
      actAs(admin);
      const about = { projectId: ctx.project.id, seen };
      return decision === "PUBLISHED"
        ? reviewProject({ ...about, decision })
        : reviewProject({ ...about, decision, reason: "The steps are not clear enough yet." });
    };
    expect((await decide("PUBLISHED"))?.serverError).toContain("isn't waiting for approval");
    expect((await author.send())?.serverError).toBeUndefined();
    expect((await author.send())?.serverError).toContain("awaiting review");

    // The author changes it and sends it again while staff read the old one.
    const old = await author.staffPage();
    await author.saveSteps([oneStep("Newer")], 4);
    expect((await author.newest()).submittedAt).toBeNull();
    expect((await author.send())?.serverError).toBeUndefined();
    expect((await decide("PUBLISHED", old))?.serverError).toContain("after you opened the page");
    // The summary needs no approval of its own, but a decision is about the one that was read.
    const beforeSummary = await author.staffPage();
    const { title, visibility } = await author.current();
    actAs(ctx.owner);
    const rewritten = await updateProjectBasics({
      ...author.ids,
      title,
      summary: "A summary that is long enough to save.",
      techStack: ctx.project.techStack,
      visibility,
    });
    expect(rewritten?.serverError).toBeUndefined();
    expect((await decide("PUBLISHED", beforeSummary))?.serverError).toContain(
      "after you opened the page",
    );

    // Sent back: the draft is open again, and what is on sale stays on sale.
    expect((await decide("DRAFT"))?.serverError).toBeUndefined();
    expect(await author.newest()).toMatchObject({ number: 2, submittedAt: null, approvedAt: null });
    expect((await author.current()).status).toBe("PUBLISHED");

    expect((await author.send())?.serverError).toBeUndefined();
    expect((await decide("PUBLISHED"))?.serverError).toBeUndefined();
    const approved = await author.newest();
    expect(approved.approvedAt).not.toBeNull();
    expect(await author.current()).toMatchObject({
      status: "PUBLISHED",
      publishedVersionId: approved.id,
    });
    expect(
      await db.projectRun.findUniqueOrThrow({ where: { id: ctx.projectRun.id } }),
    ).toMatchObject({ projectVersionId: ctx.version.id });

    // Staff take what is on sale off sale; its author sends it again as the next version.
    expect((await decide("DRAFT"))?.serverError).toContain("isn't waiting for approval");
    const reason = "The brief promises a job, which is not true.";
    const down = await takeOffline({ itemType: "PROJECT", itemId: ctx.project.id, reason });
    expect(down?.serverError).toBeUndefined();
    expect((await author.current()).status).toBe("DRAFT");
    expect((await author.send())?.serverError).toBeUndefined();
    const again = await author.newest();
    expect(again).toMatchObject({ number: 3, brief: approved.brief, includedReviews: 4 });
    expect(again.steps.map((s) => s.title)).toEqual(["Newer"]);
    expect((await decide("PUBLISHED"))?.serverError).toBeUndefined();
    expect((await author.current()).publishedVersionId).toBe(again.id);
  });

  it("two members of staff approving at once publish it once", async () => {
    const ctx = await owned();
    const author = await authored(ctx);
    await author.saveBrief("Another brief that is long enough to be saved by this action.");
    await author.send();
    const seen = await author.staffPage();
    actAs(await createUser({ role: "admin" }));
    const approve = () =>
      reviewProject({ projectId: ctx.project.id, decision: "PUBLISHED", seen });
    const results = await Promise.all([approve(), approve()]);
    expect(results.filter((r) => r?.serverError?.includes("isn't waiting"))).toHaveLength(1);
    expect(await db.auditLog.count({ where: { action: "project.review.published" } })).toBe(1);
    expect((await author.current()).publishedVersionId).toBe(seen.versionId);
    // The studio hears of it, also once.
    expect(
      await db.notification.count({
        where: { userId: ctx.owner.id, title: { startsWith: "Version 2 of ", endsWith: " is on sale" } },
      }),
    ).toBe(1);
  });

  it("an edit and an approval at once: exactly one counts, and staff never approve what they did not read", async () => {
    const ctx = await owned();
    const author = await authored(ctx);
    const admin = await createUser({ role: "admin" });
    for (let round = 0; round < 3; round++) {
      await author.saveSteps([oneStep(`Read ${round}`)]);
      expect((await author.send())?.serverError).toBeUndefined();
      const seen = await author.staffPage();
      const page = await author.seen();
      const [edited, approved] = await Promise.all([
        runAs(ctx.owner, () =>
          saveProjectSteps({
            ...author.ids,
            seen: page,
            includedReviews: 2,
            steps: [oneStep("Not read")],
          }),
        ),
        runAs(admin, () =>
          reviewProject({ projectId: ctx.project.id, decision: "PUBLISHED", seen }),
        ),
      ]);
      expect([edited, approved].filter((r) => r?.serverError)).toHaveLength(1);
      const version = await db.projectVersion.findUniqueOrThrow({
        where: { id: seen.versionId },
        include: { steps: true },
      });
      const won = !approved?.serverError;
      expect(version.approvedAt !== null).toBe(won);
      expect(version.steps.map((s) => s.title)).toEqual([won ? `Read ${round}` : "Not read"]);
    }
  });

  it("is not published while a price does not cover it, also when the fees rose since it was sent", async () => {
    const ctx = await owned();
    const author = await authored(ctx);
    await author.saveSteps([oneStep("Build")], 3);
    expect((await author.send())?.serverError).toBeUndefined();
    const seen = await author.staffPage();
    await db.mentorFeeRate.updateMany({
      where: { tier: "SPRINT", reviewKind: "MENTOR_FINAL" },
      data: { amountMinor: 200_000n },
    });
    actAs(await createUser({ role: "admin" }));
    const refused = await reviewProject({ projectId: ctx.project.id, decision: "PUBLISHED", seen });
    expect(refused?.serverError).toMatch(/base price of ₹1,180.* 3 mentor reviews.*raise that price/);
    expect((await author.newest()).approvedAt).toBeNull();
    expect((await author.current()).publishedVersionId).toBe(ctx.version.id);
  });

  it("a lower price saved while the version is sent: one of the two is refused", async () => {
    const ctx = await owned();
    const author = await authored(ctx);
    const saved = await author.saveSteps([oneStep("First"), oneStep("Second")], 4);
    expect(saved?.data).toBeDefined();
    actAs(ctx.owner);
    const results = await Promise.all([
      submitProjectForReview(author.ids),
      // Enough for the two reviews on sale, not for four.
      setProjectPrice({ ...author.ids, amountRupees: 400 }),
    ]);
    const refused = results.filter((r) => r?.serverError);
    expect(refused).toHaveLength(1);
    expect(refused[0]!.serverError).toContain("too low");
  });

  it("a price has to cover the version on sale, and one that waits for staff", async () => {
    const ctx = await owned();
    const author = await authored(ctx);
    const price = (amountRupees: number) => {
      actAs(ctx.owner);
      return setProjectPrice({ ...author.ids, amountRupees });
    };
    const fees = (reviews: bigint) =>
      Number(TEST_FEES.checkpointFeeMinor * (reviews - 1n) + TEST_FEES.finalFeeMinor) / 100;
    // Enough for two reviews with GST, and not for four.
    const low = Math.ceil(fees(2n) * 1.18) + 1;
    expect(low).toBeLessThan(fees(4n));
    const saved = await author.saveSteps([oneStep("First"), oneStep("Second")], 4);
    expect(saved?.data).toBeDefined();
    // A draft does not hold back what is on sale.
    expect((await price(low))?.serverError).toBeUndefined();
    expect((await author.send())?.serverError).toContain("too low");
    expect((await price(Math.ceil(fees(4n) * 1.18) + 1))?.serverError).toBeUndefined();
    expect((await author.send())?.serverError).toBeUndefined();
    expect((await price(low))?.serverError).toContain("too low");
  });

  it("the database refuses to change what was approved, or to mix versions", async () => {
    const ctx = await owned();
    const { version, projectStep, rubric, projectRun, project } = ctx;
    const [criterionRow] = await db.rubricCriterion.findMany({ where: { rubricId: rubric.id } });
    const level = await db.rubricLevel.findFirstOrThrow({ where: { criterionId: criterionRow!.id } });
    const openCriterion = await db.rubricCriterion.create({
      data: { name: "Open", weightBps: 1, rubric: { create: { name: "Open" } } },
    });
    const step = {
      organizationId: ctx.tenant.id,
      projectVersionId: version.id,
      title: "Late",
      description: "",
      position: 9,
    };
    const next = await createVersion(
      project,
      { rubricId: rubric.id, steps: [{ title: "Next", isReviewCheckpoint: true }] },
      { approve: false },
    );
    const other = await createProjectRun({
      organizationId: ctx.tenant.id,
      learnerId: ctx.learner.id,
    });
    const refused: Array<[what: string, write: () => Promise<unknown>, why: RegExp]> = [
      ["the brief", () => db.projectVersion.update({ where: { id: version.id }, data: { brief: "x" } }), /not allowed/],
      ["the approval", () => db.projectVersion.update({ where: { id: version.id }, data: { approvedAt: null } }), /not allowed/],
      ["the version", () => db.projectVersion.delete({ where: { id: version.id } }), /not allowed/],
      ["a step", () => db.projectStep.update({ where: { id: projectStep.id }, data: { title: "x" } }), /is approved/],
      ["a new step", () => db.projectStep.create({ data: step }), /is approved/],
      ["a removed step", () => db.projectStep.delete({ where: { id: projectStep.id } }), /is approved/],
      ["a step moved in", () => db.projectStep.update({ where: { id: next.steps[0]!.id }, data: { projectVersionId: version.id } }), /is approved/],
      ["the guide", () => db.rubric.update({ where: { id: rubric.id }, data: { name: "x" } }), /it is final/],
      ["a criterion", () => db.rubricCriterion.update({ where: { id: criterionRow!.id }, data: { weightBps: 1 } }), /it is final/],
      ["a new criterion", () => db.rubricCriterion.create({ data: { rubricId: rubric.id, name: "x", weightBps: 1 } }), /it is final/],
      ["a criterion moved in", () => db.rubricCriterion.update({ where: { id: openCriterion.id }, data: { rubricId: rubric.id } }), /it is final/],
      ["a criterion moved out", () => db.rubricCriterion.update({ where: { id: criterionRow!.id }, data: { rubricId: openCriterion.rubricId } }), /it is final/],
      ["a new level", () => db.rubricLevel.create({ data: { criterionId: criterionRow!.id, position: 9, label: "x", scoreBps: 1 } }), /it is final/],
      ["a removed level", () => db.rubricLevel.delete({ where: { id: level.id } }), /it is final/],
      ["all levels", () => db.$executeRaw`TRUNCATE "rubric_levels"`, /not allowed/],
      ["a level", () => db.rubricLevel.update({ where: { id: level.id }, data: { scoreBps: 1 } }), /it is final/],
      ["another version for a run", () => db.projectRun.update({ where: { id: projectRun.id }, data: { projectVersionId: next.id } }), /not allowed/],
      ["a draft on sale", () => db.product.update({ where: { id: project.id }, data: { publishedVersionId: next.id } }), /is not approved/],
      ["another project's version on sale", () => db.product.update({ where: { id: project.id }, data: { publishedVersionId: other.version.id } }), /foreign key/i],
      ["on sale with no version", () => db.product.update({ where: { id: project.id }, data: { publishedVersionId: null } }), /projects_on_sale_has_version/],
      ["a second draft", () => createVersion(project, { rubricId: rubric.id, steps: [] }, { approve: false }), /unique/i],
      ["work for a step of another version", () => db.stepSubmission.create({ data: { projectRunId: projectRun.id, projectVersionId: version.id, projectStepId: next.steps[0]!.id } }), /foreign key/i],
      ["work under another version", () => db.stepSubmission.create({ data: { projectRunId: projectRun.id, projectVersionId: next.id, projectStepId: next.steps[0]!.id } }), /foreign key/i],
    ];
    for (const [what, write, why] of refused) {
      const message = await write().then(() => "accepted", databaseMessage);
      expect(message, what).toMatch(why);
    }
    // A draft is still open.
    await db.projectStep.update({ where: { id: next.steps[0]!.id }, data: { title: "Renamed" } });
  });

  it("is sent for approval only when the weights are exactly 100% and the price covers the reviews", async () => {
    const ctx = await owned();
    const author = await authored(ctx);
    await author.saveSteps([oneStep("Build")]);
    const { send } = author;
    await author.saveGuide([criterion("Works", 6000), criterion("Reads well", 3000)]);
    expect((await send())?.serverError).toMatch(/add up to 90%.*add 10%/);
    await author.saveGuide([criterion("Works", 6000), criterion("Reads well", 4001)]);
    expect((await send())?.serverError).toContain("take away 0.01%");
    expect((await author.newest()).submittedAt).toBeNull();

    await author.saveGuide([criterion("Works", 6000), criterion("Reads well", 4000)]);
    // Ten reviews cost more than the price brings in.
    await author.saveSteps([oneStep("Build")], 10);
    expect((await send())?.serverError).toContain("too low for this project");
    await author.saveSteps([oneStep("Build")]);
    expect((await send())?.serverError).toBeUndefined();
    expect((await author.newest()).submittedAt).not.toBeNull();
  });

  it("the largest project an author can write is saved in one go", async () => {
    const ctx = await owned();
    const author = await authored(ctx);
    const steps = Array.from({ length: 20 }, (_, i) => ({
      ...oneStep(`Step ${i + 1}`, i < 9),
      deliverables: Array.from({ length: 10 }, (_, d) => `file ${d}`),
    }));
    expect((await author.saveSteps(steps, 10))?.serverError).toBeUndefined();
    const { steps: saved } = await author.newest();
    expect(saved).toHaveLength(20);
    // All of them, in the order the author wrote them.
    expect(saved.map((s) => s.title)).toEqual(steps.map((s) => s.title));
    for (const step of saved) expect(step.deliverables).toEqual(steps[0]!.deliverables);
  });

  it("a programme gives it only while it is approved, and staff see which licences cost more", async () => {
    const ctx = await owned();
    await makePlatform(ctx.tenant.id);
    const { tenant, owner } = await createTenant({ type: "COMPANY" });
    const organizationId = tenant.id;
    const program = await db.program.create({
      data: { organizationId, title: "Programme", slug: "programme" },
    });
    await db.programItem.create({
      data: {
        organizationId,
        programId: program.id,
        position: 0,
        productType: "PROJECT",
        productId: ctx.project.id,
      },
    });
    const cohort = await db.programGroup.create({
      data: { organizationId, programId: program.id, name: "C1", status: "OPEN" },
    });
    const license = await db.license.create({
      data: {
        organizationId,
        kind: "PROGRAM",
        programId: program.id,
        seats: 5,
        startsAt: new Date(Date.now() - DAY),
        endsAt: new Date(Date.now() + 30 * DAY),
        status: "ACTIVE",
        activatedAt: new Date(),
      },
    });
    const student = await createUser();
    const seat = await db.licenseSeat.create({
      data: { organizationId, licenseId: license.id, userId: student.id, status: "ACTIVATED", activatedAt: new Date() },
    });
    const enrolWhile = async (status: "DRAFT" | "PUBLISHED") => {
      await db.product.update({ where: { id: ctx.project.id }, data: { status } });
      actAs(owner);
      const result = await bulkEnrollSeats({
        tenantSlug: tenant.slug,
        programGroupId: cohort.id,
        seatIds: [seat.id],
      });
      return {
        leftOut: result?.data?.comingSoon,
        runs: await db.projectRun.count({ where: { userId: student.id } }),
      };
    };
    expect(await enrolWhile("DRAFT")).toEqual({ leftOut: [ctx.project.title], runs: 0 });
    // A version that is being written or waits for staff does not hold up the one on sale.
    const author = await authored(ctx);
    await author.saveSteps([oneStep("Build")], 3);
    expect(await enrolWhile("PUBLISHED")).toEqual({ leftOut: [], runs: 1 });
    expect(
      await db.projectRun.findFirstOrThrow({ where: { userId: student.id } }),
    ).toMatchObject({ projectVersionId: ctx.version.id });

    const facing = async (includedReviews: number, approvedReviews: number | null) =>
      (
        await licencesFacingMoreReviews({ id: ctx.project.id, includedReviews, approvedReviews })
      ).map((l) => l.id);
    expect(await facing(3, 2)).toEqual([license.id]);
    expect(await facing(2, 2)).toEqual([]);
    expect(await facing(3, null)).toEqual([]);

    // A licence that appeared after the page was opened stops the approval until staff have seen it.
    expect((await author.send())?.serverError).toBeUndefined();
    const admin = await createUser({ role: "admin" });
    const approve = async (licenceIds: string[]) => {
      const seen = await author.staffPage(licenceIds);
      actAs(admin);
      return reviewProject({ projectId: ctx.project.id, decision: "PUBLISHED", seen });
    };
    expect((await approve([]))?.serverError).toContain("Another licence now includes");
    expect((await author.newest()).approvedAt).toBeNull();
    expect((await approve([license.id]))?.serverError).toBeUndefined();

    await db.license.update({ where: { id: license.id }, data: { status: "CANCELLED" } });
    expect(await facing(3, 2)).toEqual([]);
  });

  it("two windows cannot overwrite each other, and another studio cannot edit it", async () => {
    const ctx = await owned();
    const author = await authored(ctx);
    const seen = await author.seen();
    actAs(ctx.owner);
    const save = (tenantSlug: string) =>
      saveProjectSteps({
        ...author.ids,
        tenantSlug,
        seen,
        includedReviews: 2,
        steps: [oneStep("Mine")],
      });
    const results = await Promise.all([save(ctx.tenant.slug), save(ctx.tenant.slug)]);
    expect(results.filter((r) => r?.serverError?.includes("another window"))).toHaveLength(1);
    expect(await db.projectVersion.count({ where: { projectId: ctx.project.id } })).toBe(2);
    expect((await author.newest()).steps).toHaveLength(1);

    const other = await createTenant();
    actAs(other.owner);
    expect((await save(other.tenant.slug))?.serverError).toBe("Project not found.");
    expect((await author.newest()).number).toBe(2);
  });
});

describe("a project of the platform's own organization", () => {
  const PRICE = 118_000n;

  /** Sold through the cart, replaced by a newer version before the money arrives, then paid. */
  async function sold({ markedLater = false } = {}) {
    const { tenant } = await createTenant();
    await db.organization.update({
      where: { id: tenant.id },
      data: { isPlatform: !markedLater, commissionBps: 0 },
    });
    const { project, version, rubric } = await createProjectRun({
      organizationId: tenant.id,
      learnerId: (await createUser()).id,
    });
    await db.price.create({
      data: { productType: "PROJECT", productId: project.id, amountMinor: PRICE },
    });
    const buyer = await createUser();
    await db.cart.create({
      data: { userId: buyer.id, items: { create: { productType: "PROJECT", productId: project.id } } },
    });
    actAs(buyer);
    const checkout = await createCheckout({ billingStateCode: TEST_SETTINGS.sellerStateCode });
    expect(checkout?.serverError).toBeUndefined();
    const { orderId } = checkout!.data!;
    const payment = await db.payment.findFirstOrThrow({ where: { orderId } });

    const newer = await createVersion(project, {
      rubricId: rubric.id,
      brief: "Changed",
      includedReviews: 3,
      steps: [{ title: "Changed", isReviewCheckpoint: true }],
    });
    // A checkout started now sells the newer version. The order that waits for its money keeps the one it was placed with.
    actAs(buyer);
    const later = await createCheckout({ billingStateCode: TEST_SETTINGS.sellerStateCode });
    expect(later?.serverError).toBeUndefined();
    expect(later!.data!.orderId).not.toBe(orderId);
    expect(
      await db.orderItem.findFirstOrThrow({ where: { orderId: later!.data!.orderId } }),
    ).toMatchObject({ projectVersionId: newer.id });

    const paid = fakeProvider.pay(payment.providerOrderRef!);
    actAs(buyer);
    expect((await confirmCheckout(paid))?.data?.status).toBe("confirmed");
    const item = await db.orderItem.findFirstOrThrow({ where: { orderId } });
    const run = await db.projectRun.findFirstOrThrow({ where: { orderItemId: item.id } });
    if (markedLater) {
      await db.organization.update({ where: { id: tenant.id }, data: { isPlatform: true } });
    }
    return { tenant, buyer, version, item, run, paymentRef: paid.providerPaymentRef };
  }

  /** Credit less debit of every account the item touched, by kind. */
  async function balances(orderItemId: string) {
    const entries = await db.ledgerEntry.findMany({
      where: { transaction: { orderItemId } },
      include: { account: true },
    });
    const sums: Record<string, bigint> = {};
    for (const e of entries) {
      const amount = e.direction === "CREDIT" ? e.amountMinor : -e.amountMinor;
      sums[e.account.kind] = (sums[e.account.kind] ?? 0n) + amount;
    }
    return sums;
  }
  const SOLD = { GATEWAY_CLEARING: -PRICE, TAX_PAYABLE: 18_000n, PLATFORM_REVENUE: 100_000n };
  const NOTHING = { GATEWAY_CLEARING: 0n, TAX_PAYABLE: 0n, PLATFORM_REVENUE: 0n };
  const owedToSeller = (organizationId: string) =>
    db.ledgerAccount.count({ where: { organizationId } });

  it("is booked as platform revenue, and the run keeps what was sold", async () => {
    const { tenant, version, item, run } = await sold();
    expect(item).toMatchObject({ platformFeeMinor: 100_000n, sellerEarningsMinor: 0n });
    expect(await balances(item.id)).toEqual(SOLD);
    expect(await owedToSeller(tenant.id)).toBe(0);
    expect(item.projectVersionId).toBe(version.id);
    expect(run.projectVersionId).toBe(version.id);
    // What was sold covers what its two reviews can cost.
    const budget = TEST_FEES.checkpointFeeMinor + TEST_FEES.finalFeeMinor;
    expect(SOLD.PLATFORM_REVENUE).toBeGreaterThan(budget);
  });

  it("a refund takes back exactly the sale", async () => {
    const { tenant, buyer, item, run } = await sold();
    actAs(buyer);
    expect((await requestRefund({ orderItemId: item.id }))?.serverError).toBeUndefined();
    const refund = await db.refund.findFirstOrThrow({ where: { orderItemId: item.id } });
    actAs(await createUser({ role: "admin" }));
    const decided = await decideRefund({ refundId: refund.id, decision: "APPROVED" });
    expect(decided?.serverError).toBeUndefined();
    expect(await balances(item.id)).toEqual(NOTHING);
    expect(await owedToSeller(tenant.id)).toBe(0);
    expect((await db.projectRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe(
      "REFUNDED",
    );
  });

  const loseDispute = (paymentRef: string) => {
    const now = Math.floor(Date.now() / 1000);
    return deliverWebhook(
      {
        event: "payment.dispute.lost",
        created_at: now,
        payload: {
          payment: { entity: { id: paymentRef, amount: Number(PRICE), currency: "INR" } },
          dispute: {
            entity: {
              id: `disp_${paymentRef}`,
              payment_id: paymentRef,
              amount: Number(PRICE),
              amount_deducted: Number(PRICE),
              currency: "INR",
              reason_code: "goods_not_received",
              respond_by: now + 86_400,
              status: "lost",
              phase: "chargeback",
            },
          },
        },
      },
      "evt_platform_dispute_lost",
    );
  };

  it("a lost dispute takes back exactly the sale", async () => {
    const { tenant, item, paymentRef } = await sold();
    expect((await loseDispute(paymentRef)).status).toBe(200);
    expect(await db.ledgerTransaction.count({ where: { kind: "CHARGEBACK" } })).toBe(1);
    expect(await balances(item.id)).toEqual(NOTHING);
    expect(await owedToSeller(tenant.id)).toBe(0);
  });

  it("a refund that fails at the bank books the same sale again", async () => {
    const { tenant, buyer, item, paymentRef } = await sold();
    actAs(buyer);
    await requestRefund({ orderItemId: item.id });
    const { id } = await db.refund.findFirstOrThrow({ where: { orderItemId: item.id } });
    actAs(await createUser({ role: "admin" }));
    await decideRefund({ refundId: id, decision: "APPROVED" });
    expect(await balances(item.id)).toEqual(NOTHING);
    const { providerRefundRef } = await db.refund.findUniqueOrThrow({ where: { id } });
    const entity = {
      id: providerRefundRef,
      payment_id: paymentRef,
      status: "failed",
      notes: { refundId: id },
    };
    const response = await deliverWebhook(
      { event: "refund.failed", payload: { refund: { entity } } },
      "evt_platform_refund_failed",
    );
    expect(response.status).toBe(200);
    expect(await balances(item.id)).toEqual(SOLD);
    expect(await owedToSeller(tenant.id)).toBe(0);
  });

  it("a sale booked to the seller before the organization was marked is reversed as it was booked", async () => {
    const { item, paymentRef } = await sold({ markedLater: true });
    expect(await balances(item.id)).toEqual({
      GATEWAY_CLEARING: -PRICE,
      TAX_PAYABLE: 18_000n,
      EARNINGS_PAYABLE: 100_000n,
    });
    expect((await loseDispute(paymentRef)).status).toBe(200);
    expect(await balances(item.id)).toEqual({
      GATEWAY_CLEARING: 0n,
      TAX_PAYABLE: 0n,
      EARNINGS_PAYABLE: 0n,
    });
  });

  it("there is at most one such organization", async () => {
    const [a, b] = [await createTenant(), await createTenant()];
    const mark = (id: string) =>
      db.organization.update({ where: { id }, data: { isPlatform: true } });
    await mark(a.tenant.id);
    await expect(mark(b.tenant.id)).rejects.toThrow();
  });
});

describe("an unpaid order of an older version", () => {
  /** A buyer with a coupon and an open order, after which a newer version went on sale. */
  async function overtaken() {
    const { tenant } = await createTenant();
    const { project, rubric, version } = await createProjectRun({
      organizationId: tenant.id,
      learnerId: (await createUser()).id,
    });
    await db.price.create({
      data: { productType: "PROJECT", productId: project.id, amountMinor: 118_000n },
    });
    await db.coupon.create({
      data: { code: "TEN", name: "Ten", discountType: "PERCENT", percentBps: 1_000, maxPerUser: 1 },
    });
    const buyer = await createUser();
    await db.cart.create({
      data: { userId: buyer.id, items: { create: { productType: "PROJECT", productId: project.id } } },
    });
    const checkout = () => {
      actAs(buyer);
      return createCheckout({
        billingStateCode: TEST_SETTINGS.sellerStateCode,
        couponCode: "TEN",
      });
    };
    const first = (await checkout())!.data!.orderId;
    // The same version comes back as the same order.
    expect((await checkout())?.data?.orderId).toBe(first);
    const newer = await createVersion(project, {
      rubricId: rubric.id,
      steps: [{ title: "Newer", isReviewCheckpoint: true }],
    });
    const payment = await db.payment.findFirstOrThrow({ where: { orderId: first } });
    return { buyer, checkout, first, version, newer, payment };
  }
  const statusOf = async (id: string) =>
    (await db.order.findUniqueOrThrow({ where: { id } })).status;

  it("gives its coupon back to a new order of the version on sale", async () => {
    const { checkout, first, newer } = await overtaken();
    const second = await checkout();
    expect(second?.serverError).toBeUndefined();
    expect(second!.data!.orderId).not.toBe(first);
    expect(await statusOf(first)).toBe("EXPIRED");
    expect(
      await db.orderItem.findFirstOrThrow({ where: { orderId: second!.data!.orderId } }),
    ).toMatchObject({ projectVersionId: newer.id });
  });

  it("is left alone once it is paid, and gives what it sold", async () => {
    const { buyer, checkout, first, version, payment } = await overtaken();
    const paid = fakeProvider.pay(payment.providerOrderRef!);
    expect((await checkout())?.serverError).toContain("another unpaid checkout");
    expect(await statusOf(first)).toBe("PENDING_PAYMENT");
    actAs(buyer);
    expect((await confirmCheckout(paid))?.data?.status).toBe("confirmed");
    expect(await db.projectRun.findFirstOrThrow({ where: { userId: buyer.id } })).toMatchObject({
      projectVersionId: version.id,
    });
  });

  it("paid after its release while the new order uses the coupon, the money is held for a refund", async () => {
    const { buyer, checkout, first, version, payment } = await overtaken();
    expect((await checkout())?.serverError).toBeUndefined();
    const paid = fakeProvider.pay(payment.providerOrderRef!);
    // The newer order holds the coupon now, so this money goes back in full and nothing is given for it.
    actAs(buyer);
    await confirmCheckout(paid);
    expect(await statusOf(first)).toBe("EXPIRED");
    expect(await db.refund.count({ where: { paymentId: payment.id } })).toBe(1);
    expect(await db.projectRun.count({ where: { projectVersionId: version.id, userId: buyer.id } })).toBe(0);
  });
});
