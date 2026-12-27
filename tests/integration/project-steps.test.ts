import { describe, expect, it } from "vitest";

import { confirmCheckout, createCheckout } from "@/actions/checkout";
import { grantReviewRound, replaceMentor } from "@/actions/mentor";
import {
  finalizeProjectInstance,
  reviewMilestoneSubmission,
  submitMilestone,
} from "@/actions/project-work";
import {
  reviewProject,
  saveMarkingGuide,
  saveProjectSteps,
  submitProjectForReview,
  updateProjectBasics,
} from "@/actions/projects";
import { bulkEnrollSeats } from "@/actions/program";
import { decideRefund, requestRefund } from "@/actions/refunds";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { licencesFacingMoreReviews } from "@/lib/enterprise/project-licences";

import { deliverWebhook } from "./support/checkout";
import { fakeProvider } from "./support/fake-provider";
import {
  boughtProject,
  createProjectRun,
  createTenant,
  createUser,
  scoreAll,
  TEST_FEES,
  TEST_SETTINGS,
} from "./support/fixtures";
import { actAs } from "./support/session";

/** Steps, self-checks, the reviews a run includes, edits while a run is active, and whose revenue it is. */

const DAY = 86_400_000;

type Bought = Awaited<ReturnType<typeof boughtProject>>;

/** A run in progress of a project with steps "M1" and "Second" for the mentor and "Own" for the student. */
async function running(run: Partial<Prisma.ProjectInstanceUncheckedCreateInput> = {}) {
  const ctx = await boughtProject({
    run: {
      status: "IN_PROGRESS",
      startedAt: new Date(Date.now() - 12 * DAY),
      mentorKickoffAt: new Date(Date.now() - 10 * DAY),
      dueAt: new Date(Date.now() + 4 * DAY),
      ...run,
    },
  });
  const own = await addStep(ctx, "Own", false);
  return { ...ctx, own };
}
const addStep = (ctx: Bought, title: string, isReviewCheckpoint: boolean) =>
  db.milestone.create({
    data: {
      organizationId: ctx.tenant.id,
      projectId: ctx.project.id,
      title,
      description: "",
      position: 1,
      isReviewCheckpoint,
    },
  });

const submit = (ctx: Bought, milestoneId = ctx.milestone.id, notes?: string) => {
  actAs(ctx.learner);
  return submitMilestone({
    projectInstanceId: ctx.instance.id,
    milestoneId,
    notes: notes ?? "Here is my work.",
  });
};
async function review(
  ctx: Bought,
  decision: "APPROVED" | "CHANGES_REQUESTED",
  mentor = ctx.mentor,
) {
  const open = await db.projectReview.findFirstOrThrow({
    where: { projectInstanceId: ctx.instance.id, status: "PENDING" },
  });
  actAs(mentor);
  const result = await reviewMilestoneSubmission({
    projectReviewId: open.id,
    decision,
    summary: "Read it end to end against the guide.",
  });
  expect(result?.serverError).toBeUndefined();
}
const verdict = async (ctx: Bought, decision: "PASS" | "FAIL", mentor = ctx.mentor) => {
  const scores = await scoreAll(ctx.instance.id, 55);
  actAs(mentor);
  return finalizeProjectInstance({
    projectInstanceId: ctx.instance.id,
    decision,
    summary: "Marked every step against the guide.",
    scores,
  });
};
const grant = (ctx: Bought, extraReviews: number) => {
  actAs(ctx.admin);
  return grantReviewRound({ projectInstanceId: ctx.instance.id, extraReviews });
};
const reload = (ctx: Bought) =>
  db.projectInstance.findUniqueOrThrow({ where: { id: ctx.instance.id } });
const reviewsOf = (ctx: Bought) =>
  db.projectReview.count({
    where: { projectInstanceId: ctx.instance.id, status: { not: "CANCELLED" } },
  });
const feesPaid = () => db.ledgerTransaction.count({ where: { kind: "MENTOR_FEE" } });
const latest = (milestoneId: string) =>
  db.milestoneSubmission.findFirstOrThrow({
    where: { milestoneId },
    orderBy: { attemptNo: "desc" },
  });

describe("the reviews a project includes", () => {
  it("two: one for the step, then the final marking of the fixed work", async () => {
    const ctx = await running();
    expect((await submit(ctx))?.data?.inReview).toBe(true);
    await review(ctx, "CHANGES_REQUESTED");
    expect((await submit(ctx))?.data?.inReview).toBe(false);
    expect((await latest(ctx.milestone.id)).status).toBe("SUBMITTED");
    expect((await reload(ctx)).status).toBe("IN_PROGRESS");
    expect(await reviewsOf(ctx)).toBe(1);

    expect((await verdict(ctx, "PASS"))?.serverError).toBeUndefined();
    expect((await reload(ctx)).status).toBe("PASSED");
    expect(await reviewsOf(ctx)).toBe(2);
    expect(await feesPaid()).toBe(2);
  });

  it("parallel submits never open more than one, and the last one is never spent on a step", async () => {
    const ctx = await running({ includedReviews: 3 });
    const second = await addStep(ctx, "Second", true);
    const everywhere = () =>
      Promise.all(
        [ctx.milestone.id, second.id, ctx.milestone.id, second.id].map((id) => submit(ctx, id)),
      );
    for (let round = 0; round < 5; round++) {
      await everywhere();
      const open = await db.projectReview.count({
        where: { projectInstanceId: ctx.instance.id, status: "PENDING" },
      });
      expect(open).toBeLessThanOrEqual(1);
      expect(await reviewsOf(ctx)).toBeLessThanOrEqual(2);
      if (open === 1) await review(ctx, "CHANGES_REQUESTED");
    }
    // Both steps had their first review; neither took the other's.
    const seen = await db.projectReview.findMany({
      where: { projectInstanceId: ctx.instance.id },
      include: { milestoneSubmission: true },
    });
    expect(new Set(seen.map((r) => r.milestoneSubmission!.milestoneId))).toEqual(
      new Set([ctx.milestone.id, second.id]),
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
      projectInstanceId: ctx.instance.id,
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
        where: { action: "project.review_round.granted", entityId: ctx.instance.id },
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
    // The extra review is for the final marking, and only of work that was handed in again.
    expect((await verdict(ctx, "PASS"))?.serverError).toContain("not approved or handed in");
    expect((await verdict(ctx, "FAIL"))?.serverError).toContain("not finished yet");
    expect((await submit(ctx))?.data?.inReview).toBe(false);
    expect((await verdict(ctx, "PASS"))?.serverError).toBeUndefined();

    const finals = await db.projectReview.findMany({
      where: { projectInstanceId: ctx.instance.id, kind: "MENTOR_FINAL" },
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
    await db.projectInstance.update({
      where: { id: ctx.instance.id },
      data: { dueAt: new Date(Date.now() - 30 * DAY) },
    });
    expect((await verdict(ctx, "FAIL"))?.serverError).toBeUndefined();
    expect((await grant(ctx, 0))?.serverError).toBeUndefined();
    const { dueAt } = await reload(ctx);
    expect(dueAt!.getTime()).toBeGreaterThan(Date.now() + 13.9 * DAY);
    expect((await verdict(ctx, "FAIL"))?.serverError).toContain("not finished yet");
    expect(await feesPaid()).toBe(2);
  });

  it("a full mentor's failed run opens only with a free place, or for another mentor", async () => {
    const ctx = await running({ status: "FAILED", completedAt: new Date() });
    const limit = (maxActiveInstances: number) =>
      db.mentorProfile.update({ where: { id: ctx.profile.id }, data: { maxActiveInstances } });
    await limit(0);
    expect((await grant(ctx, 0))?.serverError).toContain("mentor is full (0 of 0 projects)");
    expect(await reload(ctx)).toMatchObject({ status: "FAILED", extraReviews: 0 });

    actAs(ctx.admin);
    const opened = await grantReviewRound({
      projectInstanceId: ctx.instance.id,
      extraReviews: 0,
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
      projectInstanceId: ctx.instance.id,
      mentorProfileId: profile.id,
    });
    expect(replaced?.serverError).toBeUndefined();

    const other = await running({ status: "FAILED", completedAt: new Date() });
    await db.mentorProfile.update({
      where: { id: other.profile.id },
      data: { maxActiveInstances: 1 },
    });
    expect((await grant(other, 0))?.serverError).toBeUndefined();
  });

  it("a self-check handed in as often as allowed does not promise more", async () => {
    const ctx = await running();
    await db.milestoneSubmission.create({
      data: {
        projectInstanceId: ctx.instance.id,
        projectId: ctx.project.id,
        milestoneId: ctx.own.id,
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
    await db.milestoneSubmission.create({
      data: {
        projectInstanceId: ctx.instance.id,
        projectId: ctx.project.id,
        milestoneId: ctx.milestone.id,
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
    await db.milestone.update({
      where: { id: ctx.milestone.id },
      data: { isReviewCheckpoint: false },
    });
    actAs(ctx.learner);
    await submitMilestone({ projectInstanceId: ctx.instance.id, milestoneId: ctx.own.id });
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
    const ticked = await submitMilestone({
      projectInstanceId: ctx.instance.id,
      milestoneId: ctx.own.id,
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
    const empty = await submitMilestone({
      projectInstanceId: ctx.instance.id,
      milestoneId: ctx.milestone.id,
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

/** The author's side of a project: its owner, signed in, and the two save actions. */
async function authored(ctx: {
  tenant: { slug: string };
  owner: Parameters<typeof actAs>[0];
  project: { id: string };
}) {
  const ids = { tenantSlug: ctx.tenant.slug, projectId: ctx.project.id };
  const current = () => db.project.findUniqueOrThrow({ where: { id: ctx.project.id } });
  return {
    ids,
    current,
    saveSteps: async (steps: ReturnType<typeof oneStep>[], includedReviews = 2) => {
      const { stepsVersion } = await current();
      actAs(ctx.owner);
      return saveProjectSteps({ ...ids, stepsVersion, includedReviews, steps });
    },
    saveGuide: async (criteria: ReturnType<typeof criterion>[]) => {
      const { rubricId } = await current();
      actAs(ctx.owner);
      return saveMarkingGuide({ ...ids, rubricId, criteria });
    },
  };
}

describe("editing a project", () => {
  async function owned() {
    const { tenant, owner } = await createTenant();
    const learner = await createUser();
    const ctx = await createProjectRun({ organizationId: tenant.id, learnerId: learner.id });
    await db.price.create({
      data: { itemType: "PROJECT", projectId: ctx.project.id, amountMinor: 118_000n },
    });
    return { ...ctx, tenant, owner, learner };
  }

  it("takes it off sale until it is approved again, and a student who started keeps everything", async () => {
    const ctx = await owned();
    const author = await authored(ctx);
    const before = await db.projectInstance.findUniqueOrThrow({ where: { id: ctx.instance.id } });

    expect(
      (await author.saveSteps([oneStep("New A"), oneStep("New B")], 4))?.serverError,
    ).toBeUndefined();
    expect((await author.saveGuide([criterion("New", 10_000)]))?.serverError).toBeUndefined();
    const project = await author.current();
    expect(project).toMatchObject({ status: "DRAFT", stepsVersion: 2, includedReviews: 4 });
    expect(project.rubricId).not.toBe(before.rubricId);

    const after = await db.projectInstance.findUniqueOrThrow({ where: { id: ctx.instance.id } });
    expect(after).toMatchObject({
      stepsVersion: 1,
      rubricId: before.rubricId,
      includedReviews: 2,
      brief: before.brief,
    });
    // The run goes on with its own step, and a step added since is not part of it.
    actAs(ctx.learner);
    const hand = (milestoneId: string) =>
      submitMilestone({ projectInstanceId: ctx.instance.id, milestoneId, notes: "Work" });
    const added = await db.milestone.findFirstOrThrow({ where: { title: "New A" } });
    expect((await hand(added.id))?.serverError).toBe("Step not found.");
    expect((await hand(ctx.milestone.id))?.data?.inReview).toBe(true);
    // Nor can the row itself be rewritten.
    await expect(
      db.projectInstance.update({ where: { id: ctx.instance.id }, data: { includedReviews: 9 } }),
    ).rejects.toThrow();

    // Only the approval path puts it back on sale.
    const admin = await createUser({ role: "admin" });
    const page = async () => {
      const { stepsVersion, rubricId, includedReviews, updatedAt } = await author.current();
      return { stepsVersion, rubricId, includedReviews, updatedAt, licenceIds: [] as string[] };
    };
    const approve = async (seen?: Awaited<ReturnType<typeof page>>) => {
      seen ??= await page();
      actAs(admin);
      return reviewProject({ projectId: ctx.project.id, decision: "PUBLISHED", seen });
    };
    expect((await approve())?.serverError).toContain("isn't waiting for approval");
    actAs(ctx.owner);
    expect((await submitProjectForReview(author.ids))?.serverError).toBeUndefined();

    // The author changes it and sends it again while staff read the old one.
    const old = await page();
    await author.saveSteps([oneStep("Newer")], 4);
    actAs(ctx.owner);
    expect((await submitProjectForReview(author.ids))?.serverError).toBeUndefined();
    expect((await approve(old))?.serverError).toContain("after you opened the page");
    // The brief needs no approval of its own, but a decision is about the one that was read.
    const beforeBrief = await page();
    actAs(ctx.owner);
    const { title, summary, techStack, visibility } = await author.current();
    const rewritten = await updateProjectBasics({
      ...author.ids,
      title,
      summary: "A summary that is long enough to save.",
      brief: "Another brief that is long enough to be saved by this action.",
      techStack,
      visibility,
    });
    expect(rewritten?.serverError).toBeUndefined();
    expect(summary).not.toBe((await author.current()).summary);
    expect((await approve(beforeBrief))?.serverError).toContain("after you opened the page");
    expect((await author.current()).status).toBe("IN_REVIEW");

    expect((await approve())?.serverError).toBeUndefined();
    expect(await author.current()).toMatchObject({ status: "PUBLISHED", approvedReviews: 4 });
  });

  it("is sent for approval only when the weights are exactly 100% and the price covers the reviews", async () => {
    const ctx = await owned();
    const author = await authored(ctx);
    await author.saveSteps([oneStep("Build")]);
    const send = () => {
      actAs(ctx.owner);
      return submitProjectForReview(author.ids);
    };
    await author.saveGuide([criterion("Works", 6000), criterion("Reads well", 3000)]);
    expect((await send())?.serverError).toMatch(/add up to 90%.*add 10%/);
    await author.saveGuide([criterion("Works", 6000), criterion("Reads well", 4001)]);
    expect((await send())?.serverError).toContain("take away 0.01%");
    expect((await author.current()).status).toBe("DRAFT");

    await author.saveGuide([criterion("Works", 6000), criterion("Reads well", 4000)]);
    // Ten reviews cost more than the price brings in.
    await author.saveSteps([oneStep("Build")], 10);
    expect((await send())?.serverError).toContain("too low for this project");
    await author.saveSteps([oneStep("Build")]);
    expect((await send())?.serverError).toBeUndefined();
    expect((await author.current()).status).toBe("IN_REVIEW");
  });

  it("the largest project an author can write is saved in one go", async () => {
    const ctx = await owned();
    const author = await authored(ctx);
    const steps = Array.from({ length: 20 }, (_, i) => ({
      ...oneStep(`Step ${i + 1}`, i < 9),
      deliverables: Array.from({ length: 10 }, (_, d) => `file ${d}`),
    }));
    expect((await author.saveSteps(steps, 10))?.serverError).toBeUndefined();
    const saved = await db.milestone.findMany({ where: { version: 2 } });
    expect(saved).toHaveLength(20);
    // All of them, in the order the author wrote them.
    for (const step of saved) expect(step.deliverables).toEqual(steps[0]!.deliverables);
  });

  it("a programme gives it only while it is approved, and staff see which licences cost more", async () => {
    const ctx = await owned();
    const { tenant, owner } = await createTenant({ type: "ENTERPRISE" });
    const organizationId = tenant.id;
    const program = await db.program.create({
      data: { organizationId, title: "Programme", slug: "programme" },
    });
    await db.programItem.create({
      data: {
        organizationId,
        programId: program.id,
        position: 0,
        itemType: "PROJECT",
        projectId: ctx.project.id,
      },
    });
    const cohort = await db.programCohort.create({
      data: { organizationId, programId: program.id, name: "C1", status: "OPEN" },
    });
    const license = await db.orgLicense.create({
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
      data: { organizationId, licenseId: license.id, userId: student.id, status: "ACTIVATED" },
    });
    const enrolWhile = async (status: "DRAFT" | "IN_REVIEW" | "PUBLISHED") => {
      await db.project.update({ where: { id: ctx.project.id }, data: { status } });
      actAs(owner);
      const result = await bulkEnrollSeats({
        tenantSlug: tenant.slug,
        programCohortId: cohort.id,
        seatIds: [seat.id],
      });
      return {
        leftOut: result?.data?.comingSoon,
        runs: await db.projectInstance.count({ where: { userId: student.id } }),
      };
    };
    expect(await enrolWhile("IN_REVIEW")).toEqual({ leftOut: [ctx.project.title], runs: 0 });
    expect(await enrolWhile("DRAFT")).toEqual({ leftOut: [ctx.project.title], runs: 0 });
    expect(await enrolWhile("PUBLISHED")).toEqual({ leftOut: [], runs: 1 });

    const facing = async (includedReviews: number, approvedReviews: number | null) =>
      (
        await licencesFacingMoreReviews({ id: ctx.project.id, includedReviews, approvedReviews })
      ).map((l) => l.id);
    expect(await facing(3, 2)).toEqual([license.id]);
    expect(await facing(2, 2)).toEqual([]);
    expect(await facing(3, null)).toEqual([]);

    // A licence that appeared after the page was opened stops the approval until staff have seen it.
    const { stepsVersion, rubricId, includedReviews, updatedAt } = await db.project.update({
      where: { id: ctx.project.id },
      data: { status: "IN_REVIEW", approvedReviews: 2, includedReviews: 3 },
    });
    const admin = await createUser({ role: "admin" });
    const approve = (licenceIds: string[]) => {
      actAs(admin);
      const seen = { stepsVersion, rubricId, includedReviews, updatedAt, licenceIds };
      return reviewProject({ projectId: ctx.project.id, decision: "PUBLISHED", seen });
    };
    expect((await approve([]))?.serverError).toContain("Another licence now includes");
    expect((await approve([license.id]))?.serverError).toBeUndefined();

    await db.orgLicense.update({ where: { id: license.id }, data: { status: "CANCELLED" } });
    expect(await facing(3, 2)).toEqual([]);
  });

  it("two windows cannot overwrite each other, and another studio cannot edit it", async () => {
    const ctx = await owned();
    const author = await authored(ctx);
    actAs(ctx.owner);
    const save = (tenantSlug: string) =>
      saveProjectSteps({
        ...author.ids,
        tenantSlug,
        stepsVersion: 1,
        includedReviews: 2,
        steps: [oneStep("Mine")],
      });
    const results = await Promise.all([save(ctx.tenant.slug), save(ctx.tenant.slug)]);
    expect(results.filter((r) => r?.serverError?.includes("another window"))).toHaveLength(1);
    expect(await db.milestone.count({ where: { version: 2 } })).toBe(1);

    const other = await createTenant();
    actAs(other.owner);
    expect((await save(other.tenant.slug))?.serverError).toBe("Project not found.");
    expect((await author.current()).stepsVersion).toBe(2);
  });
});

describe("a project of the platform's own organization", () => {
  const PRICE = 118_000n;

  /** Sold through the cart, edited by its author before the money arrives, then paid. */
  async function sold({ markedLater = false } = {}) {
    const { tenant, owner } = await createTenant();
    await db.organization.update({
      where: { id: tenant.id },
      data: { isPlatform: !markedLater, commissionBps: 0 },
    });
    const { project } = await createProjectRun({
      organizationId: tenant.id,
      learnerId: (await createUser()).id,
    });
    await db.price.create({
      data: { itemType: "PROJECT", projectId: project.id, amountMinor: PRICE },
    });
    const buyer = await createUser();
    await db.cart.create({
      data: { userId: buyer.id, items: { create: { itemType: "PROJECT", projectId: project.id } } },
    });
    actAs(buyer);
    const checkout = await createCheckout({ billingStateCode: TEST_SETTINGS.sellerStateCode });
    expect(checkout?.serverError).toBeUndefined();
    const { orderId } = checkout!.data!;
    const payment = await db.payment.findFirstOrThrow({ where: { orderId } });

    const author = await authored({ tenant, owner, project });
    await author.saveSteps([oneStep("Changed")], 10);
    await db.project.update({ where: { id: project.id }, data: { brief: "Changed" } });

    const paid = fakeProvider.pay(payment.providerOrderRef!);
    actAs(buyer);
    expect((await confirmCheckout(paid))?.data?.status).toBe("confirmed");
    const item = await db.orderItem.findFirstOrThrow({ where: { orderId } });
    const run = await db.projectInstance.findFirstOrThrow({ where: { orderItemId: item.id } });
    if (markedLater) {
      await db.organization.update({ where: { id: tenant.id }, data: { isPlatform: true } });
    }
    return { tenant, buyer, item, run, paymentRef: paid.providerPaymentRef };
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
    const { tenant, item, run } = await sold();
    expect(item).toMatchObject({ platformFeeMinor: 100_000n, sellerEarningsMinor: 0n });
    expect(await balances(item.id)).toEqual(SOLD);
    expect(await owedToSeller(tenant.id)).toBe(0);
    expect(run).toMatchObject({ includedReviews: 2, stepsVersion: 1, brief: "The brief" });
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
    expect((await db.projectInstance.findUniqueOrThrow({ where: { id: run.id } })).status).toBe(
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
