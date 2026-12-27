import { describe, expect, it } from "vitest";

import { decideAppeal, requestAppeal } from "@/actions/appeals";
import { allowDefense, planDefense, recordDefense, reportDefense } from "@/actions/defense";
import { grantReviewRound, replaceMentor } from "@/actions/mentor";
import { finalizeProjectRun, submitStep } from "@/actions/project-work";
import type { KickoffOutcome } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { findCalendarEvent } from "@/lib/learning/calendar-access";
import { loadDefense } from "@/lib/learning/defense";
import { resolveDefenseJoin } from "@/lib/learning/defense-call";
import { loadOwedReviews, reviewDueAt } from "@/lib/learning/due-dates";

import { databaseMessage } from "./support/database-error";
import { boughtProject, createUser, handInForFinal, scoreAll, withoutGuards, workShown } from "./support/fixtures";
import { actAs } from "./support/session";

/** The live defense: who can do what and when, what a missed or failed one means, and what the database refuses. */

const LINK = "https://meet.google.com/abc-defg-hij";
const OTHER_LINK = "https://zoom.us/j/123456789";
const MINUTE = 60_000;
const DAY = 86_400_000;
const inDays = (days: number) => new Date(Date.now() + days * DAY);
const WHY = "What the student could explain, and what they could not.";

/** A Capstone going on, with everything the mentor marks handed in. */
async function ready() {
  const ctx = await boughtProject({
    tier: "CAPSTONE",
    defenseRequired: true,
    run: { status: "IN_PROGRESS", startedAt: inDays(-12), mentorKickoffAt: inDays(-10), dueAt: inDays(4) },
  });
  await db.mentorAssignment.update({ where: { id: ctx.assignment.id }, data: { assignedAt: inDays(-12) } });
  await handInForFinal(ctx);
  await db.projectRun.update({ where: { id: ctx.projectRun.id }, data: { finalMarkingDueAt: reviewDueAt(new Date()) } });
  return { ...ctx, id: ctx.projectRun.id };
}
type Ctx = Awaited<ReturnType<typeof ready>>;
type Person = Parameters<typeof actAs>[0];

const plan = (ctx: Ctx, by: Person, startsAt: Date, joinUrl = LINK) => {
  actAs(by);
  return planDefense({ projectRunId: ctx.id, startsAt, joinUrl });
};
const planned = (ctx: Ctx) =>
  db.liveSession.findFirstOrThrow({ where: { projectRunId: ctx.id, purpose: "DEFENSE", outcome: null } });
/** Lets the start of the planned defense pass, `minutes` ago. */
async function pass(ctx: Ctx, minutes = 20) {
  const call = await planned(ctx);
  const start = new Date(Date.now() - minutes * MINUTE);
  await withoutGuards((tx) =>
    tx.liveSession.update({
      where: { id: call.id },
      data: { scheduledStartAt: start, scheduledEndAt: new Date(start.getTime() + 60 * MINUTE) },
    }),
  );
  return call.id;
}
const report = (ctx: Ctx, by: Person, callId: string, outcome: KickoffOutcome) => {
  actAs(by);
  return reportDefense({ projectRunId: ctx.id, callId, outcome });
};
const record = (ctx: Ctx, by: Person, callId: string, decision: "PASS" | "FAIL") => {
  actAs(by);
  return recordDefense({ projectRunId: ctx.id, callId, decision, summary: WHY });
};
async function mark(ctx: Ctx, by: Person, decision: "PASS" | "FAIL") {
  const scores = await scoreAll(ctx.id, 80);
  const stepSubmissionIds = await workShown(ctx.id);
  actAs(by);
  return finalizeProjectRun({
    projectRunId: ctx.id,
    decision,
    summary: "Marked the handed-in work against every criterion.",
    scores,
    stepSubmissionIds,
  });
}
async function ok(action: Promise<{ serverError?: string; validationErrors?: unknown } | undefined>) {
  const result = await action;
  expect({ error: result?.serverError, invalid: result?.validationErrors }).toEqual({
    error: undefined,
    invalid: undefined,
  });
}
/** Plans one, lets its time pass and decides it. */
async function hold(ctx: Ctx, by: Person, decision: "PASS" | "FAIL") {
  await ok(plan(ctx, by, inDays(1)));
  await ok(record(ctx, by, await pass(ctx), decision));
}
const fees = () => db.ledgerTransaction.count({ where: { kind: "MENTOR_FEE" } });
const reload = (ctx: Ctx) => db.projectRun.findUniqueOrThrow({ where: { id: ctx.id } });
async function otherMentor() {
  const user = await createUser();
  const profile = await db.mentorProfile.create({ data: { userId: user.id, headline: "Other", status: "ACTIVE" } });
  return { ...user, profileId: profile.id };
}

describe("planning a live defense", () => {
  it("is for the mentor and staff, gives both the time, and keeps the link on the server", async () => {
    const ctx = await ready();
    for (const person of [ctx.learner, await createUser(), await otherMentor()]) {
      expect((await plan(ctx, person, inDays(2)))?.serverError).toContain("no project in progress");
    }
    expect((await plan(ctx, ctx.mentor, inDays(40)))?.serverError).toContain("next 30 days");
    actAs(ctx.mentor);
    const evil = await planDefense({ projectRunId: ctx.id, startsAt: inDays(1), joinUrl: "https://evil.example.test/m" });
    expect(evil?.validationErrors).toBeDefined();
    await ok(plan(ctx, ctx.mentor, inDays(2)));

    expect(await db.notification.count({ where: { userId: ctx.learner.id, title: "Live defense planned" } })).toBe(1);
    for (const person of [ctx.learner, ctx.mentor]) {
      expect(await findCalendarEvent("defense", ctx.id, person.id)).toMatchObject({
        url: expect.stringContaining(`/join/defense/${ctx.id}`),
      });
      expect(await resolveDefenseJoin(ctx.id, person.id)).toMatchObject({ kind: "early" });
      expect(await resolveDefenseJoin(ctx.id, person.id, inDays(2))).toEqual({ kind: "go", url: LINK });
    }
    expect(await findCalendarEvent("defense", ctx.id, (await createUser()).id)).toBeNull();
    expect(await resolveDefenseJoin(ctx.id, (await createUser()).id)).toEqual({ kind: "not-found" });
    // The final marking is due after it.
    const { scheduledStartAt } = await planned(ctx);
    expect((await reload(ctx)).finalMarkingDueAt).toEqual(reviewDueAt(scheduledStartAt));
    expect(await loadOwedReviews(new Date(), { projectRunId: ctx.id })).toMatchObject([{ what: "live defense" }]);
  });

  it("moves to a new row, and a new link alone does not", async () => {
    const ctx = await ready();
    await ok(plan(ctx, ctx.mentor, inDays(2)));
    const { id, scheduledStartAt } = await planned(ctx);
    await ok(plan(ctx, ctx.mentor, scheduledStartAt, OTHER_LINK));
    expect(await planned(ctx)).toMatchObject({ id, joinUrl: OTHER_LINK });
    const at = inDays(1);
    const clicks = await Promise.all([plan(ctx, ctx.mentor, at), plan(ctx, ctx.mentor, at)]);
    expect(clicks.filter((c) => c?.serverError)).toHaveLength(1);
    expect(await planned(ctx)).toMatchObject({ replacesSessionId: id });
    expect(JSON.stringify(await db.auditLogChange.findMany())).not.toContain("https://");
  });

  it("freezes the work until it is over, and after a pass until the final marking", async () => {
    const ctx = await ready();
    const handIn = () => {
      actAs(ctx.learner);
      return submitStep({ projectRunId: ctx.id, projectStepId: ctx.projectStep.id, notes: "Another version." });
    };
    await ok(plan(ctx, ctx.mentor, inDays(1)));
    expect((await handIn())?.serverError).toContain("can't be changed before the call");
    await ok(record(ctx, ctx.mentor, await pass(ctx), "PASS"));
    expect((await handIn())?.serverError).toContain("before the final marking");
  });

  it("waits while a refund is open", async () => {
    const ctx = await ready();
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
    expect((await plan(ctx, ctx.mentor, inDays(1)))?.serverError).toContain("refund open");
  });
});

describe("a missed defense", () => {
  it("by the mentor is reported by the student after 15 minutes, costs nothing and gives the days back", async () => {
    const ctx = await ready();
    const { dueAt } = await reload(ctx);
    await ok(plan(ctx, ctx.mentor, inDays(1)));
    let callId = await pass(ctx, 5);
    expect((await report(ctx, ctx.learner, callId, "MENTOR_ABSENT"))?.serverError).toContain("Wait 15 minutes");
    callId = await pass(ctx);
    expect((await report(ctx, ctx.learner, callId, "STUDENT_ABSENT"))?.serverError).toContain("Contact support");
    expect((await report(ctx, ctx.learner, callId, "HELD"))?.serverError).toBeDefined();
    await ok(report(ctx, ctx.learner, callId, "MENTOR_ABSENT"));
    expect((await record(ctx, ctx.mentor, callId, "FAIL"))?.serverError).toContain("already decided or reported");
    expect(await fees()).toBe(0);
    await ok(plan(ctx, ctx.mentor, inDays(3)));
    const moved = ((await reload(ctx)).dueAt!.getTime() - dueAt!.getTime()) / DAY;
    // The start was 20 minutes ago, which can be yesterday in India.
    expect([3, 4]).toContain(moved);
    expect(await loadDefense(db, ctx.id)).toMatchObject({ left: true, used: 0, absences: 0 });
  });

  it("by the student gives one free new call; after a second one only staff can allow another", async () => {
    const ctx = await ready();
    for (const left of [true, false]) {
      await ok(plan(ctx, ctx.mentor, inDays(1)));
      await ok(report(ctx, ctx.mentor, await pass(ctx), "STUDENT_ABSENT"));
      expect((await loadDefense(db, ctx.id)).left).toBe(left);
    }
    expect((await plan(ctx, ctx.mentor, inDays(1)))?.serverError).toContain("Only our team");
    actAs(ctx.mentor);
    expect((await allowDefense({ projectRunId: ctx.id, extraDefenses: 0 }))?.serverError).toContain("Admin access");
    actAs(ctx.admin);
    const clicks = await Promise.all([0, 0].map((extraDefenses) => allowDefense({ projectRunId: ctx.id, extraDefenses })));
    expect(clicks.filter((c) => c?.serverError)).toHaveLength(1);
    await hold(ctx, ctx.mentor, "PASS");
    await ok(mark(ctx, ctx.mentor, "PASS"));
  });

  it("was held after all: staff correct the report, the new one is off, and the mentor decides it", async () => {
    const ctx = await ready();
    await ok(plan(ctx, ctx.mentor, inDays(1)));
    const callId = await pass(ctx);
    await ok(report(ctx, ctx.learner, callId, "MENTOR_ABSENT"));
    expect((await report(ctx, ctx.mentor, callId, "HELD"))?.serverError).toContain("already reported");
    await ok(plan(ctx, ctx.mentor, inDays(2)));
    await ok(report(ctx, ctx.admin, callId, "HELD"));
    expect(await db.liveSession.count({ where: { projectRunId: ctx.id, outcome: "CANCELLED" } })).toBe(1);
    expect((await plan(ctx, ctx.mentor, inDays(2)))?.serverError).toContain("Record how");
    await ok(record(ctx, ctx.mentor, callId, "PASS"));
    expect((await report(ctx, ctx.admin, callId, "MENTOR_ABSENT"))?.serverError).toContain("already decided");
  });
});

describe("the result of a defense", () => {
  it("is recorded and paid once, by the mentor who held it", async () => {
    const ctx = await ready();
    await ok(plan(ctx, ctx.mentor, inDays(1)));
    const early = await planned(ctx);
    expect((await record(ctx, ctx.mentor, early.id, "PASS"))?.serverError).toContain("time has come");
    const callId = await pass(ctx);
    for (const person of [ctx.learner, ctx.admin, await otherMentor()]) {
      expect((await record(ctx, person, callId, "PASS"))?.serverError).toBeDefined();
    }
    const clicks = await Promise.all([record(ctx, ctx.mentor, callId, "PASS"), record(ctx, ctx.mentor, callId, "PASS")]);
    expect(clicks.filter((c) => c?.serverError)).toHaveLength(1);
    expect(await fees()).toBe(1);
    expect(await db.projectReview.findFirstOrThrow({ where: { kind: "DEFENSE" } })).toMatchObject({
      status: "COMPLETED",
      decision: "PASS",
      summary: WHY,
      liveSessionId: callId,
    });
    expect(await db.reviewedSubmission.count()).toBe(1);
  });

  it("can be repeated once; two fails end in a FAIL, and an accepted appeal brings one with another mentor", async () => {
    const ctx = await ready();
    await hold(ctx, ctx.mentor, "FAIL");
    expect((await mark(ctx, ctx.mentor, "FAIL"))?.serverError).toContain("live defense");
    await hold(ctx, ctx.mentor, "FAIL");
    expect((await plan(ctx, ctx.mentor, inDays(1)))?.serverError).toContain("Only our team");
    expect((await mark(ctx, ctx.mentor, "PASS"))?.serverError).toContain("live defense");
    await ok(mark(ctx, ctx.mentor, "FAIL"));
    expect(await fees()).toBe(3);

    actAs(ctx.learner);
    await ok(requestAppeal({ projectRunId: ctx.id, reason: "I could explain it, but the line was very bad." }));
    const appeal = await db.verdictAppeal.findFirstOrThrow();
    const next = await otherMentor();
    actAs(ctx.admin);
    await ok(decideAppeal({ decision: "ACCEPTED", appealId: appeal.id, mentorProfileId: next.profileId }));
    expect(await reload(ctx)).toMatchObject({ status: "IN_PROGRESS", extraDefenses: 1 });
    expect((await mark(ctx, next, "FAIL"))?.serverError).toContain("live defense");
    await hold(ctx, next, "PASS");
    await ok(mark(ctx, next, "PASS"));
    expect(await db.credential.count({ where: { projectRunId: ctx.id } })).toBe(1);
  });

  it("still counts when only the work did not pass and staff open the project again", async () => {
    const ctx = await ready();
    await hold(ctx, ctx.mentor, "PASS");
    await ok(mark(ctx, ctx.mentor, "FAIL"));
    actAs(ctx.admin);
    await ok(grantReviewRound({ projectRunId: ctx.id, extraReviews: 0, reopen: true }));
    expect(await reload(ctx)).toMatchObject({ extraDefenses: 0 });
    actAs(ctx.learner);
    await ok(submitStep({ projectRunId: ctx.id, projectStepId: ctx.projectStep.id, notes: "Fixed." }));
    expect(await loadDefense(db, ctx.id)).toMatchObject({ passed: true });
  });
});

it("a new mentor plans a new defense, and the one of the last mentor is off", async () => {
  const ctx = await ready();
  await ok(plan(ctx, ctx.mentor, inDays(3)));
  const next = await otherMentor();
  actAs(ctx.admin);
  await ok(replaceMentor({ projectRunId: ctx.id, mentorProfileId: next.profileId, reason: "UNAVAILABLE" }));
  expect(await loadDefense(db, ctx.id)).toMatchObject({ planned: null, left: true });
  expect((await plan(ctx, ctx.mentor, inDays(2)))?.serverError).toContain("no project in progress");
  await hold(ctx, next, "PASS");
  await ok(mark(ctx, next, "PASS"));
});

describe("the database refuses a defense", () => {
  it("without a call that was held, without a reason, or twice for one call", async () => {
    const ctx = await ready();
    await ok(plan(ctx, ctx.mentor, inDays(1)));
    const callId = await pass(ctx);
    const write = (data: { summary?: string; supersedesReviewId?: string }) =>
      db.projectReview
        .create({
          data: {
            projectRunId: ctx.id,
            kind: "DEFENSE",
            reviewerId: ctx.mentor.id,
            mentorAssignmentId: ctx.assignment.id,
            liveSessionId: callId,
            status: "COMPLETED",
            decision: "PASS",
            completedAt: new Date(),
            ...data,
          },
        })
        .then(() => "", databaseMessage);
    expect(await write({ summary: WHY })).toContain("who held the call");
    await ok(record(ctx, ctx.mentor, callId, "FAIL"));
    const { id } = await db.projectReview.findFirstOrThrow({ where: { liveSessionId: callId } });
    expect(await write({ supersedesReviewId: id })).toContain("says why");
    expect(await write({ summary: WHY, supersedesReviewId: id })).not.toBe("");
    const undo = db.liveSession.update({ where: { id: callId }, data: { outcome: "MENTOR_ABSENT", status: "CANCELLED" } });
    expect(await undo.then(() => "", databaseMessage)).toContain("was held");
  });
});
