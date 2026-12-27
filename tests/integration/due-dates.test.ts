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
import { decideRefund, settleFailedRefund } from "@/actions/refunds";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { PATIENT_DAILY_LIMIT } from "@/lib/email/outbox";
import { istDay, istDayStart } from "@/lib/ist";
import { remindAboutDueDates } from "@/lib/learning/due-date-reminders";
import { loadOwedReviews, reviewDueAt } from "@/lib/learning/due-dates";
import { sweepReminders } from "@/lib/reminders";

import { boughtProject, createUser, handInForFinal, passTwoFactor, scoreAll } from "./support/fixtures";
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

describe("more time on a licensed project", () => {
  async function licensed(endsAt: Date) {
    const ctx = await running();
    const license = await db.orgLicense.create({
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
    await db.projectInstance.update({
      where: { id: ctx.id },
      data: { source: "ORG_LICENSE", orderItemId: null, orgLicenseId: license.id },
    });
    return ctx;
  }
  const add = (ctx: Run, dueAt: Date) => {
    actAs(ctx.admin);
    return addProjectTime({ projectInstanceId: ctx.id, days: 30, dueAt });
  };

  it("stops where the licence ends, and a refused extension is not used up", async () => {
    const endsAt = inDays(9);
    const ctx = await licensed(endsAt);
    expect((await extend(ctx))?.serverError).toBeUndefined();
    expect((await reload(ctx)).dueAt).toEqual(endsAt);
    expect((await add(ctx, endsAt))?.serverError).toContain("no more time to add");

    const none = await licensed(inDays(3));
    expect((await extend(none))?.serverError).toContain("no more time to add");
    expect((await add(none, none.instance.dueAt!))?.serverError).toContain("no more time to add");
    expect(await reload(none)).toMatchObject({
      dueAt: none.instance.dueAt,
      dueDateExtendedAt: null,
    });

    const byStaff = await licensed(endsAt);
    expect((await add(byStaff, byStaff.instance.dueAt!))?.serverError).toBeUndefined();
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
      const ctx = await running();
      await waitingFor(ctx, 1);
      await review(ctx, "CHANGES_REQUESTED");
      await db.projectInstance.update({ where: { id: ctx.id }, data: { dueAt } });
      actAs(ctx.admin);
      const allowed = await grantReviewRound({ projectInstanceId: ctx.id, extraReviews: 0 });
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
        projectInstanceId: ctx.id,
        days: 5,
        dueAt: ctx.instance.dueAt!,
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
      projectInstanceId: ctx.id,
      days: 5,
      dueAt: ctx.instance.dueAt!,
    });
    expect(own?.serverError).toContain("Someone else");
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
    const open = await db.projectReview.findFirstOrThrow({ where: { projectInstanceId: ctx.id } });
    expect(open.turnaroundTargetAt).toEqual(reviewDueAt(new Date()));
    expect(await told(ctx.learner.id, "Your due date has moved")).toBe(1);
    expect((await review(ctx, "APPROVED"))?.serverError).toBeUndefined();
    expect(await daysMoved(ctx)).toBe(5);
  };

  it("gives the held days back once and the mentor 3 fresh days, when it is rejected", async () => {
    const { ctx, refundId } = await held();
    actAs(ctx.admin);
    const reject = () => decideRefund({ refundId, decision: "REJECTED" });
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
    expect(await remindAboutDueDates()).toMatchObject({ reviewsLate: 0 });
    actAs(ctx.admin);
    const closed = await settleFailedRefund({ refundId, step: "CLOSE" });
    expect(closed?.serverError).toBeUndefined();
    await afterwards(ctx);
  });
});

describe("a new mentor while a kickoff is owed", () => {
  it("has 3 days from that kickoff, also when its time was set before they came", async () => {
    const ctx = await running();
    await waitingFor(ctx, 1);
    const kickoffAt = inDays(6);
    await db.projectInstance.update({
      where: { id: ctx.id },
      data: { mentorKickoffAt: kickoffAt, mentorMissedKickoffAt: inDays(-10) },
    });
    await replace(ctx);
    const open = await db.projectReview.findFirstOrThrow({ where: { projectInstanceId: ctx.id } });
    expect(open.turnaroundTargetAt).toEqual(reviewDueAt(kickoffAt));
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

  it("reach everyone when there are more than fit in one page, also with the same due date", async () => {
    const due = on(7);
    const students = [];
    for (let i = 0; i < 3; i += 1) students.push((await running({ dueAt: due })).learner.id);
    const mentors = [];
    for (let i = 0; i < 3; i += 1) {
      const ctx = await running({ dueAt: on(20) });
      if (i === 0) {
        await db.projectInstance.update({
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
