import { beforeEach, describe, expect, it, vi } from "vitest";

import { addProjectTime, extendDueDate } from "@/actions/due-dates";
import { recordKickoffOutcome } from "@/actions/kickoff";
import {
  grantReviewRound,
  markMentorUnavailable,
  replaceMentor,
  rescheduleKickoff,
} from "@/actions/mentor";
import {
  finalizeProjectRun,
  reviewStepSubmission,
  submitStep,
} from "@/actions/project-work";
import { decideRefund, requestRefund, settleFailedRefund } from "@/actions/refunds";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { PATIENT_DAILY_LIMIT } from "@/lib/email/outbox";
import { istDay, istDayStart } from "@/lib/ist";
import { remindAboutDueDates } from "@/lib/learning/due-date-reminders";
import { countDays, daysGivenBack, loadOwedReviews, reviewDueAt } from "@/lib/learning/due-dates";
import { sweepReminders } from "@/lib/reminders";
import { loadStaffWork, tellStaffWhatWaits } from "@/lib/staff-work";

import {
  boughtProject,
  createUser,
  handInForFinal,
  passTwoFactor,
  scoreAll,
  workShown,
  withoutGuards,
} from "./support/fixtures";
import { actAs } from "./support/session";

/** Due dates: the one extension, late reviews, the days given back, and who is reminded of what. */

const DAY = 86_400_000;
const inDays = (days: number) => new Date(Date.now() + days * DAY);
const mail = vi.mocked(sendEmail);

beforeEach(() => {
  mail.mockReset();
  mail.mockResolvedValue({ id: "resend_1" });
});

/** A bought project in progress: kicked off ten days ago, due in four, with one step for the mentor. */
async function running(
  run: Partial<Prisma.ProjectRunUncheckedCreateInput> = {},
  moreSteps: Array<{ title: string; isReviewCheckpoint: boolean }> = [],
) {
  const ctx = await boughtProject({
    version: { moreSteps },
    run: {
      status: "IN_PROGRESS",
      startedAt: inDays(-12),
      mentorKickoffAt: inDays(-10),
      dueAt: inDays(4),
      ...run,
    },
  });
  await db.mentorAssignment.update({
    where: { id: ctx.assignment.id },
    data: { assignedAt: inDays(-12) },
  });
  return { ...ctx, id: ctx.projectRun.id };
}
type Run = Awaited<ReturnType<typeof running>>;

const reload = (ctx: Run) => db.projectRun.findUniqueOrThrow({ where: { id: ctx.id } });
const daysMoved = async (ctx: Run, from = ctx.projectRun.dueAt!) =>
  ((await reload(ctx)).dueAt!.getTime() - from.getTime()) / DAY;
const told = (userId: string, title: string) =>
  db.notification.count({ where: { userId, title } });

/** What the table says, in the order it was written, without what was taken back. */
const credits = async (ctx: Run) =>
  (
    await db.projectDayCredit.findMany({
      where: { projectRunId: ctx.id, takenBackAt: null },
      orderBy: { id: "asc" },
    })
  ).map((c) => [c.reason, c.days]);
/** Two at once: how many were written. */
const both = async (write: () => Promise<unknown>) =>
  (await Promise.allSettled([write(), write()])).filter((r) => r.status === "fulfilled").length;

const extend = (ctx: Run) => {
  actAs(ctx.learner);
  return extendDueDate({ projectRunId: ctx.id });
};
const submit = (ctx: Run) => {
  actAs(ctx.learner);
  return submitStep({
    projectRunId: ctx.id,
    projectStepId: ctx.projectStep.id,
    notes: "Here is my work.",
  });
};
/** Hands in the step, as if `days` days ago. */
async function waitingFor(ctx: Run, days: number) {
  expect((await submit(ctx))?.data?.inReview).toBe(true);
  await db.projectReview.updateMany({
    where: { projectRunId: ctx.id, status: "PENDING" },
    data: { dueAt: reviewDueAt(inDays(-days)) },
  });
}
async function review(ctx: Run, decision: "APPROVED" | "CHANGES_REQUESTED", mentor = ctx.mentor) {
  const open = await db.projectReview.findFirstOrThrow({
    where: { projectRunId: ctx.id, kind: "MENTOR_CHECKPOINT" },
    orderBy: { createdAt: "desc" },
  });
  actAs(mentor);
  return reviewStepSubmission({
    projectReviewId: open.id,
    decision,
    summary: "Read it end to end against the guide.",
  });
}
const fail = async (ctx: Run, shown?: string[]) => {
  const scores = await scoreAll(ctx.id, 30);
  const stepSubmissionIds = shown ?? (await workShown(ctx.id));
  actAs(ctx.mentor);
  return finalizeProjectRun({
    projectRunId: ctx.id,
    decision: "FAIL",
    summary: "Marked every step against the guide.",
    scores,
    stepSubmissionIds,
  });
};
async function replace(ctx: Run, kickoffAt?: Date) {
  const user = await createUser();
  const profile = await db.mentorProfile.create({
    data: { userId: user.id, headline: "Other", status: "ACTIVE" },
  });
  actAs(ctx.admin);
  const result = await replaceMentor({
    projectRunId: ctx.id,
    mentorProfileId: profile.id,
    reason: "UNRESPONSIVE",
    kickoffAt,
  });
  expect(result?.serverError).toBeUndefined();
  return user;
}
const askRefund = async (ctx: Run) => {
  const payment = await db.payment.findFirstOrThrow({ where: { orderId: ctx.item.orderId } });
  await db.refund.create({
    data: {
      paymentId: payment.id,
      orderItemId: ctx.item.id,
      kind: "ITEM",
      amountMinor: ctx.item.totalMinor,
      reason: "PRE_KICKOFF",
      status: "REQUESTED",
      requestedById: ctx.learner.id,
    },
  });
};

describe("the student's extension", () => {
  it("adds 14 days once, also when it is clicked twice, and tells the mentor", async () => {
    const ctx = await running();
    const clicks = await Promise.all([extend(ctx), extend(ctx)]);
    expect(clicks.filter((c) => c?.serverError)).toHaveLength(1);
    expect(await daysMoved(ctx)).toBe(14);
    expect((await extend(ctx))?.serverError).toContain("already used");
    expect(await told(ctx.mentor.id, "A student took more time")).toBe(1);
    expect(await credits(ctx)).toEqual([["STUDENT_EXTENSION", 14]]);
  });

  it("can still be taken after the due date, and then stops a FAIL", async () => {
    const ctx = await running({ dueAt: inDays(-2) });
    expect((await extend(ctx))?.serverError).toBeUndefined();
    expect((await fail(ctx))?.serverError).toContain("not finished yet");
    const marked = await running({ dueAt: inDays(-2) });
    expect((await fail(marked))?.serverError).toBeUndefined();
    expect((await extend(marked))?.serverError).toContain("in progress");
  });

  it("is refused to anyone else, during a refund, without a mentor and when all is handed in", async () => {
    const ctx = await running();
    actAs(ctx.mentor);
    const stranger = await extendDueDate({ projectRunId: ctx.id });
    expect(stranger?.serverError).toContain("not found");
    await askRefund(ctx);
    expect((await extend(ctx))?.serverError).toContain("refund open");

    const vacant = await running();
    await db.mentorAssignment.update({
      where: { id: vacant.assignment.id },
      data: { unassignedAt: new Date() },
    });
    expect((await extend(vacant))?.serverError).toContain("no mentor");

    const done = await running();
    await handInForFinal(done);
    expect((await extend(done))?.serverError).toContain("handed in everything");
    expect(await daysMoved(ctx)).toBe(0);
  });
});

describe("more time on a licensed project", () => {
  async function licensed(endsAt: Date) {
    const ctx = await running();
    const license = await db.license.create({
      data: {
        organizationId: ctx.tenant.id,
        kind: "CATALOG",
        seats: 1,
        startsAt: inDays(-30),
        endsAt,
        status: "ACTIVE",
        activatedAt: new Date(),
      },
    });
    await db.projectRun.update({
      where: { id: ctx.id },
      data: { source: "ORG_LICENSE", orderItemId: null, licenseId: license.id },
    });
    return ctx;
  }
  const add = (ctx: Run, dueAt: Date) => {
    actAs(ctx.admin);
    return addProjectTime({ projectRunId: ctx.id, days: 30, dueAt });
  };

  it("stops where the licence ends, and a refused extension is not used up", async () => {
    const endsAt = inDays(9);
    const ctx = await licensed(endsAt);
    expect((await extend(ctx))?.serverError).toBeUndefined();
    expect((await reload(ctx)).dueAt).toEqual(endsAt);
    expect((await add(ctx, endsAt))?.serverError).toContain("no more time to add");

    const none = await licensed(inDays(3));
    expect((await extend(none))?.serverError).toContain("no more time to add");
    expect((await add(none, none.projectRun.dueAt!))?.serverError).toContain("no more time to add");
    expect((await reload(none)).dueAt).toEqual(none.projectRun.dueAt);
    expect(await credits(none)).toEqual([]);
    // Five days, as many as the licence leaves.
    expect(await credits(ctx)).toEqual([["STUDENT_EXTENSION", 5]]);

    const byStaff = await licensed(endsAt);
    expect((await add(byStaff, byStaff.projectRun.dueAt!))?.serverError).toBeUndefined();
    expect((await reload(byStaff)).dueAt).toEqual(endsAt);
  });
});

describe("a late review", () => {
  it("moves the due date by the days beyond 3, once, and says so", async () => {
    const ctx = await running();
    await waitingFor(ctx, 8);
    const clicks = await Promise.all([review(ctx, "APPROVED"), review(ctx, "APPROVED")]);
    expect(clicks.filter((c) => c?.serverError)).toHaveLength(1);
    expect(await daysMoved(ctx)).toBe(5);
    expect(await told(ctx.learner.id, "Your due date has moved")).toBe(1);
  });

  it("in time moves nothing", async () => {
    const ctx = await running();
    await waitingFor(ctx, 3);
    expect((await review(ctx, "CHANGES_REQUESTED"))?.serverError).toBeUndefined();
    expect(await daysMoved(ctx)).toBe(0);
    expect(await told(ctx.learner.id, "Your due date has moved")).toBe(0);
  });

  it("cannot be waited out: no FAIL while it is open, and 3 full days to make the changes", async () => {
    // Handed in on the last day, five days ago.
    const ctx = await running({ dueAt: inDays(-5) });
    await waitingFor(ctx, 5);
    expect((await fail(ctx))?.serverError).toContain("still waiting");
    expect((await review(ctx, "CHANGES_REQUESTED"))?.serverError).toBeUndefined();
    expect((await reload(ctx)).dueAt).toEqual(reviewDueAt(new Date()));
    const notice = await db.notification.findFirstOrThrow({
      where: { userId: ctx.learner.id, title: "Your due date has moved" },
    });
    expect(notice.body).toMatch(/at least 3 days/);
    expect((await fail(ctx))?.serverError).toContain("not finished yet");
    // An approval asks for nothing, so it leaves the date.
    const approved = await running({ dueAt: inDays(-1) });
    await waitingFor(approved, 1);
    await review(approved, "APPROVED");
    expect(await daysMoved(approved)).toBe(0);
  });

  it("is given back when the mentor is replaced, and the new one gets 3 days", async () => {
    const ctx = await running();
    await waitingFor(ctx, 8);
    const next = await replace(ctx);
    expect(await daysMoved(ctx)).toBe(5);
    const open = await db.projectReview.findFirstOrThrow({ where: { projectRunId: ctx.id } });
    expect(open.dueAt).toEqual(reviewDueAt(new Date()));
    expect((await review(ctx, "APPROVED", next))?.serverError).toBeUndefined();
    expect(await daysMoved(ctx)).toBe(5);
  });

  it("and a time without a mentor never count the same day twice", async () => {
    const ctx = await running();
    await waitingFor(ctx, 8);
    actAs(ctx.admin);
    await markMentorUnavailable({ projectRunId: ctx.id, reason: "UNRESPONSIVE" });
    expect(await daysMoved(ctx)).toBe(5);
    // As if they had left two days ago: those two days were given back already.
    await db.mentorAssignment.update({
      where: { id: ctx.assignment.id },
      data: { unassignedAt: new Date(Date.now() - 2 * DAY + 60_000) },
    });
    await replace(ctx);
    expect(await daysMoved(ctx)).toBe(5);
  });

  it("and a missed kickoff never count the same day twice", async () => {
    const ctx = await running();
    await waitingFor(ctx, 8);
    expect((await review(ctx, "CHANGES_REQUESTED"))?.serverError).toBeUndefined();
    expect(await daysMoved(ctx)).toBe(5);
    // Staff learn that the mentor never came to the kickoff ten days ago.
    actAs(ctx.admin);
    const projectRunId = ctx.id;
    await recordKickoffOutcome({ projectRunId, outcome: "MENTOR_ABSENT" });
    const kickoffAt = new Date(ctx.projectRun.mentorKickoffAt!.getTime() + 13 * DAY);
    const moved = await rescheduleKickoff({ projectRunId, kickoffAt });
    expect(moved?.serverError).toBeUndefined();
    expect(await daysMoved(ctx)).toBe(13);
  });
});

describe("the final marking", () => {
  it("is owed within 3 days from when everything was done, whatever is handed in again", async () => {
    const ctx = await running();
    await waitingFor(ctx, 1);
    expect((await reload(ctx)).finalMarkingDueAt).toBeNull();
    await review(ctx, "APPROVED");
    expect((await reload(ctx)).finalMarkingDueAt).toEqual(reviewDueAt(new Date()));

    const own = await running();
    await withoutGuards((tx) =>
      tx.projectStep.update({
        where: { id: own.projectStep.id },
        data: { isReviewCheckpoint: false },
      }),
    );
    await submit(own);
    const late = reviewDueAt(inDays(-5));
    await db.projectRun.update({
      where: { id: own.id },
      data: { finalMarkingDueAt: late },
    });
    await submit(own);
    expect((await reload(own)).finalMarkingDueAt).toEqual(late);
    expect(await loadOwedReviews(new Date(), { mentorUserId: own.mentor.id })).toMatchObject([
      { projectRunId: own.id, what: "final marking", dueAt: late },
    ]);
    // It ends the wait, and a run opened again later counts from the date with those days.
    expect((await fail(own))?.serverError).toBeUndefined();
    expect(await reload(own)).toMatchObject({ status: "FAILED", finalMarkingDueAt: null });
    expect(await daysMoved(own)).toBe(2);
  });

  const withSelfCheck = () => running({}, [{ title: "Own", isReviewCheckpoint: false }]);
  const tick = (ctx: Run) => {
    actAs(ctx.learner);
    return submitStep({ projectRunId: ctx.id, projectStepId: ctx.version.steps[1]!.id });
  };
  const READY = "Ready for the final marking";

  it("never waits for a step the student checks alone", async () => {
    const ctx = await withSelfCheck();
    await waitingFor(ctx, 1);
    await review(ctx, "APPROVED");
    expect((await reload(ctx)).finalMarkingDueAt).toEqual(reviewDueAt(new Date()));
    // The student owes nothing now, so the one extension is not spent on it.
    expect((await extend(ctx))?.serverError).toContain("everything your mentor marks");

    // Ticking it off while the mentor is late neither restarts the date nor takes days away.
    const late = reviewDueAt(inDays(-5));
    await db.projectRun.update({ where: { id: ctx.id }, data: { finalMarkingDueAt: late } });
    const shown = await workShown(ctx.id);
    expect((await tick(ctx))?.serverError).toBeUndefined();
    expect((await reload(ctx)).finalMarkingDueAt).toEqual(late);
    expect(await told(ctx.mentor.id, READY)).toBe(0);
    expect(await daysMoved(ctx)).toBe(0);

    // Nor does it hold up a marking that is being written.
    expect((await fail(ctx, shown))?.serverError).toBeUndefined();
    expect(await reload(ctx)).toMatchObject({ status: "FAILED", finalMarkingDueAt: null });
    expect(await daysMoved(ctx)).toBe(2);
  });

  it("can be a FAIL with a self-check left, also before the due date", async () => {
    const ctx = await withSelfCheck();
    expect((await tick(ctx))?.serverError).toBeUndefined();
    expect((await reload(ctx)).finalMarkingDueAt).toBeNull();
    expect((await fail(ctx))?.serverError).toContain("not finished yet: M1");

    const other = await withSelfCheck();
    await waitingFor(other, 1);
    await review(other, "APPROVED");
    expect((await fail(other))?.serverError).toBeUndefined();
  });

  it("starts again after a FAIL once the reviewed work is handed in again", async () => {
    const ctx = await withSelfCheck();
    await waitingFor(ctx, 1);
    await review(ctx, "APPROVED");
    expect((await fail(ctx))?.serverError).toBeUndefined();
    actAs(ctx.admin);
    const opened = await grantReviewRound({ projectRunId: ctx.id, extraReviews: 0, reopen: true });
    expect(opened?.serverError).toBeUndefined();
    expect((await tick(ctx))?.serverError).toBeUndefined();
    expect((await reload(ctx)).finalMarkingDueAt).toBeNull();

    expect((await submit(ctx))?.data?.inReview).toBe(false);
    expect((await reload(ctx)).finalMarkingDueAt).toEqual(reviewDueAt(new Date()));
    await submit(ctx);
    expect(await told(ctx.mentor.id, READY)).toBe(1);
  });

  it("is owed by a new mentor also when only a self-check is left", async () => {
    const ctx = await withSelfCheck();
    await waitingFor(ctx, 1);
    await review(ctx, "APPROVED");
    await replace(ctx);
    expect((await reload(ctx)).finalMarkingDueAt).toEqual(reviewDueAt(new Date()));
  });

  it("passes to a new mentor with 3 fresh days", async () => {
    const ctx = await running();
    await waitingFor(ctx, 1);
    await review(ctx, "APPROVED");
    await db.projectRun.update({
      where: { id: ctx.id },
      data: { finalMarkingDueAt: reviewDueAt(inDays(-7)) },
    });
    await replace(ctx);
    expect((await reload(ctx)).finalMarkingDueAt).toEqual(reviewDueAt(new Date()));
    expect(await daysMoved(ctx)).toBe(4);
  });
});

describe("time that staff give", () => {
  it("comes with another review on a project that is past its due date, and only then", async () => {
    const outOfReviews = async (dueAt: Date) => {
      const ctx = await running();
      await waitingFor(ctx, 1);
      await review(ctx, "CHANGES_REQUESTED");
      await db.projectRun.update({ where: { id: ctx.id }, data: { dueAt } });
      actAs(ctx.admin);
      const allowed = await grantReviewRound({
        projectRunId: ctx.id,
        extraReviews: 0,
        reopen: false,
      });
      expect(allowed?.serverError).toBeUndefined();
      return ctx;
    };
    const late = await outOfReviews(inDays(-6));
    expect((await reload(late)).dueAt!.getTime()).toBeGreaterThan(Date.now() + 13.9 * DAY);
    const near = inDays(3);
    expect((await reload(await outOfReviews(near))).dueAt).toEqual(near);
  });

  it("does not give again the days of a vacancy or a late review that are already in it", async () => {
    const vacant = await running({ dueAt: inDays(-1) });
    await db.mentorAssignment.update({
      where: { id: vacant.assignment.id },
      data: { unassignedAt: new Date(Date.now() - 3 * DAY + 60_000) },
    });
    const late = await running({ dueAt: inDays(-1) });
    await waitingFor(late, 6);
    for (const ctx of [vacant, late]) {
      actAs(ctx.admin);
      const added = await addProjectTime({
        projectRunId: ctx.id,
        days: 5,
        dueAt: ctx.projectRun.dueAt!,
      });
      expect(added?.serverError).toBeUndefined();
      // Three days waited, then five: from the date, which is ahead again.
      expect(await daysMoved(ctx)).toBe(8);
      await replace(ctx);
      expect(await daysMoved(ctx)).toBe(8);
    }
  });

  it("is not for staff to give to themselves", async () => {
    const ctx = await running();
    await passTwoFactor(ctx.learner.id);
    actAs({ ...ctx.learner, role: ctx.admin.role });
    const own = await addProjectTime({
      projectRunId: ctx.id,
      days: 5,
      dueAt: ctx.projectRun.dueAt!,
    });
    expect(own?.serverError).toContain("Someone else");
  });

  it("is added once by two clicks, and only by staff", async () => {
    const ctx = await running();
    const add = () =>
      addProjectTime({ projectRunId: ctx.id, days: 5, dueAt: ctx.projectRun.dueAt! });
    actAs(ctx.learner);
    expect((await add())?.serverError).toContain("Admin access");
    actAs(ctx.admin);
    const clicks = await Promise.all([add(), add()]);
    expect(clicks.filter((c) => c?.serverError)).toHaveLength(1);
    expect(await daysMoved(ctx)).toBe(5);
    expect(await credits(ctx)).toEqual([["STAFF", 5]]);
    expect(await told(ctx.learner.id, "You have more time")).toBe(1);
  });
});

describe("a refund request that ends with the project going on", () => {
  /** Handed in eight days ago, and asked for a refund four days ago. */
  async function held() {
    const ctx = await running();
    await waitingFor(ctx, 8);
    await askRefund(ctx);
    const refund = await db.refund.findFirstOrThrow({ where: { orderItemId: ctx.item.id } });
    await db.refund.update({ where: { id: refund.id }, data: { createdAt: inDays(-4) } });
    return { ctx, refundId: refund.id };
  }
  const afterwards = async (ctx: Run) => {
    // One day late before the request, then four on hold.
    expect(await daysMoved(ctx)).toBe(5);
    expect(await credits(ctx)).toEqual([["LATE_REVIEW", 1], ["REFUND_HOLD", 4]]);
    const open = await db.projectReview.findFirstOrThrow({ where: { projectRunId: ctx.id } });
    expect(open.dueAt).toEqual(reviewDueAt(new Date()));
    expect(await told(ctx.learner.id, "Your due date has moved")).toBe(1);
    expect((await review(ctx, "APPROVED"))?.serverError).toBeUndefined();
    expect(await daysMoved(ctx)).toBe(5);
  };

  it("gives the held days back once and the mentor 3 fresh days, when it is rejected", async () => {
    const { ctx, refundId } = await held();
    actAs(ctx.admin);
    const reject = () => decideRefund({ refundId, decision: "REJECTED", reason: "The rules give nothing back here." });
    const clicks = await Promise.all([reject(), reject()]);
    expect(clicks.filter((c) => c?.serverError)).toHaveLength(1);
    await afterwards(ctx);
  });

  it("does the same when a refund that failed is closed, and holds everything until then", async () => {
    const { ctx, refundId } = await held();
    await db.refund.update({
      where: { id: refundId },
      data: { status: "FAILED", failureReason: "Refused" },
    });
    expect((await extend(ctx))?.serverError).toContain("refund open");
    expect(await loadOwedReviews(new Date(), { mentorUserId: ctx.mentor.id })).toEqual([]);
    expect((await loadStaffWork()).filter((w) => w.count > 0).map((w) => w.key)).toEqual(["failed-refunds"]);
    actAs(ctx.admin);
    const closed = await settleFailedRefund({ refundId, step: "CLOSE" });
    expect(closed?.serverError).toBeUndefined();
    await afterwards(ctx);
  });
});

describe("the days on record", () => {
  it("explain every move of the due date, and name the review", async () => {
    const ctx = await running({ dueAt: inDays(-5) });
    await waitingFor(ctx, 5);
    const review1 = await db.projectReview.findFirstOrThrow({ where: { projectRunId: ctx.id } });
    expect((await review(ctx, "CHANGES_REQUESTED"))?.serverError).toBeUndefined();
    // Two days late, then from three days ago to the end of the third day from now.
    expect(await credits(ctx)).toEqual([["LATE_REVIEW", 2], ["TIME_TO_FIX", 6]]);
    const rows = await db.projectDayCredit.findMany({ where: { projectRunId: ctx.id } });
    expect(rows.map((r) => r.projectReviewId)).toEqual([review1.id, review1.id]);
    expect(rows.map((r) => r.givenById)).toEqual([ctx.mentor.id, ctx.mentor.id]);
    expect(rows.reduce((sum, r) => sum + r.days, 0)).toBe(
      istDay((await reload(ctx)).dueAt!) - istDay(ctx.projectRun.dueAt!),
    );
    expect(countDays(await daysGivenBack(db, ctx.id))).toBe(2);
  });

  it("of a missed kickoff can be taken back and given again, and leave a late review alone", async () => {
    const ctx = await running();
    await waitingFor(ctx, 8);
    await review(ctx, "CHANGES_REQUESTED");
    actAs(ctx.admin);
    const projectRunId = ctx.id;
    const report = (outcome: "MENTOR_ABSENT" | "STUDENT_ABSENT") =>
      recordKickoffOutcome({ projectRunId, outcome });
    await report("MENTOR_ABSENT");
    const kickoffAt = new Date(ctx.projectRun.mentorKickoffAt!.getTime() + 13 * DAY);
    await rescheduleKickoff({ projectRunId, kickoffAt });
    expect(await daysMoved(ctx)).toBe(13);
    expect((await report("STUDENT_ABSENT"))?.serverError).toBeUndefined();
    expect(await daysMoved(ctx)).toBe(5);
    expect(await credits(ctx)).toEqual([["LATE_REVIEW", 5]]);
    const clicks = await Promise.all([report("MENTOR_ABSENT"), report("MENTOR_ABSENT")]);
    expect(clicks.filter((c) => c?.serverError)).toHaveLength(1);
    expect(await daysMoved(ctx)).toBe(13);
    expect(countDays(await daysGivenBack(db, ctx.id))).toBe(13);
  });

  it("stay when a failed project is opened again, so the extension stays used", async () => {
    const ctx = await running();
    await extend(ctx);
    await db.projectRun.update({ where: { id: ctx.id }, data: { dueAt: inDays(-1) } });
    expect((await fail(ctx))?.serverError).toBeUndefined();
    actAs(ctx.admin);
    const allowed = await grantReviewRound({ projectRunId: ctx.id, extraReviews: 0, reopen: true });
    expect(allowed?.serverError).toBeUndefined();
    expect((await reload(ctx)).status).toBe("CHANGES_REQUESTED");
    expect((await extend(ctx))?.serverError).toContain("already used");
    expect(await credits(ctx)).toEqual([["STUDENT_EXTENSION", 14], ["EXTRA_REVIEW", 15]]);
  });

  it("stay with a refunded project, with the days its review was late when the student asked", async () => {
    const ctx = await running();
    await waitingFor(ctx, 8);
    actAs(ctx.learner);
    expect((await requestRefund({ orderItemId: ctx.item.id }))?.serverError).toBeUndefined();
    const refund = await db.refund.findFirstOrThrow({ where: { orderItemId: ctx.item.id } });
    actAs(ctx.admin);
    const approved = await decideRefund({ refundId: refund.id, decision: "APPROVED" });
    expect(approved?.serverError).toBeUndefined();
    expect((await reload(ctx)).status).toBe("REFUNDED");
    expect(await credits(ctx)).toEqual([["LATE_REVIEW", 5]]);
  });

  it("are written once by two requests at once, whatever the code does", async () => {
    const ctx = await running();
    await waitingFor(ctx, 1);
    const { id: projectReviewId } = await db.projectReview.findFirstOrThrow({
      where: { projectRunId: ctx.id },
    });
    const by = { projectRunId: ctx.id, givenById: ctx.admin.id };
    const wait = { ...by, days: 2, fromDay: new Date("2027-01-05"), toDay: new Date("2027-01-06") };
    const add = (data: Prisma.ProjectDayCreditUncheckedCreateInput) => () =>
      db.projectDayCredit.create({ data });
    expect(await both(add({ ...by, reason: "STUDENT_EXTENSION", days: 14 }))).toBe(1);
    expect(await both(add({ ...by, reason: "TIME_TO_FIX", days: 3, projectReviewId }))).toBe(1);
    for (const reason of ["LATE_REVIEW", "NO_MENTOR", "MISSED_KICKOFF", "REFUND_HOLD"] as const) {
      expect(await both(add({ ...wait, reason }))).toBe(1);
    }
    // Staff can add time as often as they decide to.
    expect(await both(add({ ...by, reason: "STAFF", days: 5 }))).toBe(2);
  });

  it("cannot contradict themselves", async () => {
    const ctx = await running();
    const other = await running();
    await waitingFor(other, 1);
    const foreign = await db.projectReview.findFirstOrThrow({ where: { projectRunId: other.id } });
    const by = { projectRunId: ctx.id, givenById: ctx.admin.id };
    const fromDay = new Date("2027-01-05");
    const wrong: Prisma.ProjectDayCreditUncheckedCreateInput[] = [
      { ...by, reason: "STAFF", days: 0 },
      { ...by, reason: "STAFF", days: 1, fromDay, toDay: fromDay },
      { ...by, reason: "LATE_REVIEW", days: 1 },
      { ...by, reason: "LATE_REVIEW", days: 3, fromDay, toDay: fromDay },
      { ...by, reason: "LATE_REVIEW", days: 1, fromDay, toDay: fromDay, takenBackAt: new Date() },
      { ...by, reason: "NO_MENTOR", days: 1, fromDay, toDay: fromDay, projectReviewId: foreign.id },
      // A review of another run.
      { ...by, reason: "LATE_REVIEW", days: 1, fromDay, toDay: fromDay, projectReviewId: foreign.id },
    ];
    for (const data of wrong) await expect(db.projectDayCredit.create({ data })).rejects.toThrow();
  });
});

describe("a new mentor while a kickoff is owed", () => {
  it("has 3 days from that kickoff, also when its time was set before they came", async () => {
    const ctx = await running();
    await waitingFor(ctx, 1);
    const kickoffAt = inDays(6);
    await db.projectRun.update({
      where: { id: ctx.id },
      data: { mentorKickoffAt: kickoffAt, mentorMissedKickoffAt: inDays(-10) },
    });
    await replace(ctx);
    const open = await db.projectReview.findFirstOrThrow({ where: { projectRunId: ctx.id } });
    expect(open.dueAt).toEqual(reviewDueAt(kickoffAt));
  });
});

describe("reminders", () => {
  // Ten in the morning in India, today: after the hour from which due dates are mailed.
  const morning = () => istDayStart(istDay(new Date()), 10);
  const on = (days: number, hour = 12) => istDayStart(istDay(new Date()) + days, hour);
  const subjects = () => mail.mock.calls.map(([m]) => `${m.to}|${m.subject.split(":")[0]}`).sort();

  it("tell a student a week before, the day before and the day after, each once", async () => {
    const week = await running({ dueAt: on(7) });
    const tomorrow = await running({ dueAt: on(1) });
    const past = await running({ dueAt: on(-1) });
    const later = await running({ dueAt: on(8) });
    await remindAboutDueDates(morning());
    expect((await remindAboutDueDates(morning())).dueDateNotices).toBe(0);
    expect(await told(week.learner.id, "Your project is due soon")).toBe(1);
    expect(await told(tomorrow.learner.id, "Your project is due tomorrow")).toBe(1);
    expect(await told(past.learner.id, "Your project is past its due date")).toBe(1);
    expect(await db.notification.count({ where: { userId: later.learner.id } })).toBe(0);

    await sweepReminders(istDayStart(istDay(new Date()), 8));
    expect(mail).not.toHaveBeenCalled();
    await sweepReminders(morning());
    await sweepReminders(morning());
    expect(subjects()).toHaveLength(2);
    expect(subjects()).toEqual(
      expect.arrayContaining([
        expect.stringContaining(`${tomorrow.learner.email}|Due on`),
        expect.stringContaining(`${past.learner.email}|Was due on`),
      ]),
    );
  });

  it("are not repeated by two jobs at once, or when the words change", async () => {
    const student = await running({ dueAt: on(1) });
    const late = await running({ dueAt: on(20) });
    await waitingFor(late, 8);
    const jobs = () => Promise.all([remindAboutDueDates(morning()), tellStaffWhatWaits(morning())]);
    await Promise.all([jobs(), jobs()]);
    const all = () => db.notification.count({ where: { dedupeKey: { not: null } } });
    // The student, and one summary for each of the two admins.
    expect(await all()).toBe(3);
    for (const { admin } of [student, late]) {
      expect(await db.notification.count({ where: { userId: admin.id, title: { startsWith: "Waiting for our team" } } })).toBe(1);
    }
    await db.notification.updateMany({ data: { title: "Older words", body: "Older words" } });
    expect((await jobs())[0].dueDateNotices).toBe(0);
    expect(await all()).toBe(3);
    // A date that moved is news.
    await db.projectRun.update({ where: { id: student.id }, data: { dueAt: on(5) } });
    expect((await remindAboutDueDates(morning())).dueDateNotices).toBe(1);
  });

  it("reach everyone when there are more than fit in one page, also with the same due date", async () => {
    const due = on(7);
    const students = [];
    for (let i = 0; i < 3; i += 1) students.push((await running({ dueAt: due })).learner.id);
    const mentors = [];
    for (let i = 0; i < 3; i += 1) {
      const ctx = await running({ dueAt: on(20) });
      if (i === 0) {
        await db.projectRun.update({
          where: { id: ctx.id },
          data: { finalMarkingDueAt: reviewDueAt(inDays(-2)) },
        });
      } else await waitingFor(ctx, 2);
      mentors.push(ctx.mentor.id);
    }
    expect((await remindAboutDueDates(morning(), 1)).dueDateNotices).toBe(6);
    for (const id of students) expect(await told(id, "Your project is due soon")).toBe(1);
    for (const id of mentors) expect(await told(id, "A review is due tomorrow")).toBe(1);
    expect((await remindAboutDueDates(morning(), 2)).dueDateNotices).toBe(0);
  });

  it("stop when the work is done, the project is on hold or the date has moved", async () => {
    const moved = await running({ dueAt: on(1) });
    await extend(moved);
    const refund = await running({ dueAt: on(1) });
    await askRefund(refund);
    const vacant = await running({ dueAt: on(1) });
    await db.mentorAssignment.update({
      where: { id: vacant.assignment.id },
      data: { unassignedAt: new Date() },
    });
    const inReview = await running({ dueAt: on(1) });
    await waitingFor(inReview, 0);
    const owed = await running({ dueAt: on(1), kickoffOutcome: "MENTOR_ABSENT" });
    await remindAboutDueDates(morning());
    await sweepReminders(morning());
    expect(mail).not.toHaveBeenCalled();
    for (const { learner } of [moved, refund, vacant, inReview, owed]) {
      expect(await told(learner.id, "Your project is due tomorrow")).toBe(0);
    }
  });

  it("leave room for a class in the evening, and are sent the next morning instead", async () => {
    const ctx = await running({ dueAt: on(1) });
    const now = morning();
    await db.outboxEmail.createMany({
      data: Array.from({ length: PATIENT_DAILY_LIMIT }, () => ({
        kind: "review-due",
        aboutId: crypto.randomUUID(),
        aboutAt: now,
        userId: ctx.mentor.id,
        subject: "Earlier today",
        text: "",
        dueAt: now,
        usefulUntil: on(1, 9),
        nextAttemptAt: now,
        status: "SENT" as const,
        attempts: 1,
        lastAttemptAt: now,
        sentAt: now,
      })),
    });
    expect(await sweepReminders(now)).toMatchObject({ queued: 1, sent: 0, limitReached: false });
    expect(await sweepReminders(on(1, 6))).toMatchObject({ sent: 1 });
  });

  it("tell the mentor the day before a review is due, unless it is done", async () => {
    const ctx = await running({ dueAt: on(20) });
    await waitingFor(ctx, 2);
    const done = await running({ dueAt: on(20) });
    await waitingFor(done, 2);
    await review(done, "CHANGES_REQUESTED");
    await remindAboutDueDates(morning());
    await remindAboutDueDates(morning());
    await sweepReminders(morning());
    expect(await told(ctx.mentor.id, "A review is due tomorrow")).toBe(1);
    expect(subjects()).toEqual([expect.stringContaining(`${ctx.mentor.email}|Review due on`)]);
  });

  it("are in the one notice a day to staff when they are late", async () => {
    const ctx = await running({ dueAt: on(20) });
    await waitingFor(ctx, 8);
    await running({ dueAt: on(-3) });
    await tellStaffWhatWaits(morning());
    await tellStaffWhatWaits(morning());
    const notices = await db.notification.findMany({ where: { userId: ctx.admin.id } });
    expect(notices.map((n) => n.title)).toEqual(["Waiting for our team: 2"]);
    expect(notices[0]!.body).toMatch(/owe and are late: 1.*\n.*past their due date: 1/);
  });
});
