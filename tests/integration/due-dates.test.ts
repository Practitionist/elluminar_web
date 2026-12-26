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
  finalizeProjectInstance,
  reviewMilestoneSubmission,
  submitMilestone,
} from "@/actions/project-work";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { istDay, istDayStart } from "@/lib/ist";
import { remindAboutDueDates } from "@/lib/learning/due-date-reminders";
import { loadOwedReviews, reviewDueAt } from "@/lib/learning/due-dates";
import { sweepReminders } from "@/lib/reminders";

import { boughtProject, createUser, handInForFinal, scoreAll } from "./support/fixtures";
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
async function running(run: Partial<Prisma.ProjectInstanceUncheckedCreateInput> = {}) {
  const ctx = await boughtProject({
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
  return { ...ctx, id: ctx.instance.id };
}
type Run = Awaited<ReturnType<typeof running>>;

const reload = (ctx: Run) => db.projectInstance.findUniqueOrThrow({ where: { id: ctx.id } });
const daysMoved = async (ctx: Run, from = ctx.instance.dueAt!) =>
  ((await reload(ctx)).dueAt!.getTime() - from.getTime()) / DAY;
const told = (userId: string, title: string) =>
  db.notification.count({ where: { userId, title } });

const extend = (ctx: Run) => {
  actAs(ctx.learner);
  return extendDueDate({ projectInstanceId: ctx.id });
};
const submit = (ctx: Run) => {
  actAs(ctx.learner);
  return submitMilestone({
    projectInstanceId: ctx.id,
    milestoneId: ctx.milestone.id,
    notes: "Here is my work.",
  });
};
/** Hands in the step, as if `days` days ago. */
async function waitingFor(ctx: Run, days: number) {
  expect((await submit(ctx))?.data?.inReview).toBe(true);
  await db.projectReview.updateMany({
    where: { projectInstanceId: ctx.id, status: "PENDING" },
    data: { turnaroundTargetAt: reviewDueAt(inDays(-days)) },
  });
}
async function review(ctx: Run, decision: "APPROVED" | "CHANGES_REQUESTED", mentor = ctx.mentor) {
  const open = await db.projectReview.findFirstOrThrow({
    where: { projectInstanceId: ctx.id, kind: "MENTOR_CHECKPOINT" },
    orderBy: { createdAt: "desc" },
  });
  actAs(mentor);
  return reviewMilestoneSubmission({
    projectReviewId: open.id,
    decision,
    summary: "Read it end to end against the guide.",
  });
}
const fail = async (ctx: Run) => {
  const scores = await scoreAll(ctx.id, 30);
  actAs(ctx.mentor);
  return finalizeProjectInstance({
    projectInstanceId: ctx.id,
    decision: "FAIL",
    summary: "Marked every step against the guide.",
    scores,
  });
};
async function replace(ctx: Run, kickoffAt?: Date) {
  const user = await createUser();
  const profile = await db.mentorProfile.create({
    data: { userId: user.id, headline: "Other", status: "ACTIVE" },
  });
  actAs(ctx.admin);
  const result = await replaceMentor({
    projectInstanceId: ctx.id,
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
    const stranger = await extendDueDate({ projectInstanceId: ctx.id });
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

  it("does not let the mentor wait for the due date and then fail the project", async () => {
    const ctx = await running({ dueAt: inDays(-1) });
    await waitingFor(ctx, 6);
    expect((await fail(ctx))?.serverError).toContain("not finished yet");
    expect(await daysMoved(ctx)).toBe(0);
    // Handed in on the last day: three days were given, and the date is past.
    const last = await running({ dueAt: inDays(-5) });
    await waitingFor(last, 5);
    expect((await fail(last))?.serverError).toBeUndefined();
    expect(await daysMoved(last)).toBe(2);
  });

  it("is given back when the mentor is replaced, and the new one gets 3 days", async () => {
    const ctx = await running();
    await waitingFor(ctx, 8);
    const next = await replace(ctx);
    expect(await daysMoved(ctx)).toBe(5);
    const open = await db.projectReview.findFirstOrThrow({ where: { projectInstanceId: ctx.id } });
    expect(open.turnaroundTargetAt).toEqual(reviewDueAt(new Date()));
    expect((await review(ctx, "APPROVED", next))?.serverError).toBeUndefined();
    expect(await daysMoved(ctx)).toBe(5);
  });

  it("and a time without a mentor never count the same day twice", async () => {
    const ctx = await running();
    await waitingFor(ctx, 8);
    actAs(ctx.admin);
    await markMentorUnavailable({ projectInstanceId: ctx.id, reason: "UNRESPONSIVE" });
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
    const projectInstanceId = ctx.id;
    await recordKickoffOutcome({ projectInstanceId, outcome: "MENTOR_ABSENT" });
    const kickoffAt = new Date(ctx.instance.mentorKickoffAt!.getTime() + 13 * DAY);
    const moved = await rescheduleKickoff({ projectInstanceId, kickoffAt });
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
    await db.milestone.update({
      where: { id: own.milestone.id },
      data: { isReviewCheckpoint: false },
    });
    await submit(own);
    const late = reviewDueAt(inDays(-5));
    await db.projectInstance.update({
      where: { id: own.id },
      data: { finalMarkingDueAt: late },
    });
    await submit(own);
    expect((await reload(own)).finalMarkingDueAt).toEqual(late);
    expect(await loadOwedReviews(new Date(), { mentorUserId: own.mentor.id })).toMatchObject([
      { projectInstanceId: own.id, what: "final marking", dueAt: late },
    ]);
    // It ends the wait, and a run opened again later counts from the date with those days.
    expect((await fail(own))?.serverError).toBeUndefined();
    expect(await reload(own)).toMatchObject({ status: "FAILED", finalMarkingDueAt: null });
    expect(await daysMoved(own)).toBe(2);
  });

  it("passes to a new mentor with 3 fresh days", async () => {
    const ctx = await running();
    await waitingFor(ctx, 1);
    await review(ctx, "APPROVED");
    await db.projectInstance.update({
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
      const ctx = await running({ dueAt });
      await waitingFor(ctx, 1);
      await review(ctx, "CHANGES_REQUESTED");
      actAs(ctx.admin);
      const allowed = await grantReviewRound({ projectInstanceId: ctx.id, extraReviews: 0 });
      expect(allowed?.serverError).toBeUndefined();
      return ctx;
    };
    const late = await outOfReviews(inDays(-6));
    expect((await reload(late)).dueAt!.getTime()).toBeGreaterThan(Date.now() + 13.9 * DAY);
    expect(await daysMoved(await outOfReviews(inDays(3)))).toBe(0);
  });

  it("is added once by two clicks, and only by staff", async () => {
    const ctx = await running();
    const add = () =>
      addProjectTime({ projectInstanceId: ctx.id, days: 5, dueAt: ctx.instance.dueAt! });
    actAs(ctx.learner);
    expect((await add())?.serverError).toContain("Admin access");
    actAs(ctx.admin);
    const clicks = await Promise.all([add(), add()]);
    expect(clicks.filter((c) => c?.serverError)).toHaveLength(1);
    expect(await daysMoved(ctx)).toBe(5);
    expect(await told(ctx.learner.id, "You have more time")).toBe(1);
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
    expect(subjects()).toEqual(
      [
        `${tomorrow.learner.email}|Your project is due tomorrow`,
        `${past.learner.email}|Your project is past its due date`,
      ].sort(),
    );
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
    expect(subjects()).toEqual([`${ctx.mentor.email}|A review is due tomorrow`]);
  });

  it("give staff one summary a day", async () => {
    const ctx = await running({ dueAt: on(20) });
    await waitingFor(ctx, 8);
    await running({ dueAt: on(-3) });
    expect(await remindAboutDueDates(morning())).toMatchObject({
      reviewsLate: 1,
      projectsPastDue: 1,
    });
    await remindAboutDueDates(morning());
    const notices = await db.notification.findMany({ where: { userId: ctx.admin.id } });
    expect(notices.map((n) => n.title)).toEqual(["Late reviews and projects"]);
    expect(notices[0]!.body).toMatch(/longest is 5 days late.*7 days or more: 1.*due date: 1/);
  });
});
