import { describe, expect, it } from "vitest";

import { recordKickoffOutcome, setKickoffLink } from "@/actions/kickoff";
import {
  assignMentorToInstance,
  cancelKickoff,
  replaceMentor,
  rescheduleKickoff,
} from "@/actions/mentor";
import JoinKickoffPage from "@/app/join/kickoff/[id]/page";
import { projectRefund, refundStateSelect } from "@/lib/commerce/project-refund";
import { db } from "@/lib/db";
import { findCalendarEvent } from "@/lib/learning/calendar-access";
import { remindAboutKickoffLinks, resolveKickoffJoin } from "@/lib/learning/kickoff-call";

import { databaseMessage } from "./support/database-error";
import { boughtProject, createUser } from "./support/fixtures";
import { actAs } from "./support/session";

/** The kickoff call: who can arrange it, who can join and when, and what is recorded about it. */

const LINK = "https://meet.google.com/abc-defg-hij";
const OTHER_LINK = "https://zoom.us/j/123456789";
const MIN = 60_000;
const DAY = 1440;
const fromNow = (minutes: number) => new Date(Date.now() + minutes * MIN);

/** A bought project whose kickoff starts in `startsIn` minutes; its mentor was assigned days before. */
async function kickoff(startsIn: number, link: string | null = LINK) {
  const ctx = await boughtProject({
    run: {
      status: "IN_PROGRESS",
      startedAt: fromNow(-3 * DAY),
      mentorKickoffAt: fromNow(startsIn),
      dueAt: fromNow(startsIn + 14 * DAY),
    },
  });
  await db.mentorAssignment.update({
    where: { id: ctx.assignment.id },
    data: { assignedAt: fromNow(-3 * DAY), kickoffUrl: link },
  });
  return { ...ctx, id: ctx.instance.id };
}

async function otherMentor() {
  const user = await createUser();
  const profile = await db.mentorProfile.create({
    data: { userId: user.id, headline: "Other", status: "ACTIVE" },
  });
  return { ...user, profileId: profile.id };
}

const askForRefund = async (ctx: Awaited<ReturnType<typeof kickoff>>) => {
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

const linkOf = async (id: string) =>
  (await db.mentorAssignment.findFirst({ where: { projectInstanceId: id, unassignedAt: null } }))
    ?.kickoffUrl;
const outcomeOf = async (id: string) =>
  (await db.projectInstance.findUniqueOrThrow({ where: { id } })).kickoffOutcome;

describe("joining a kickoff", () => {
  it("sends the student and the mentor to the meeting, from before the start to an hour after", async () => {
    for (const startsIn of [10, -50]) {
      const ctx = await kickoff(startsIn);
      expect(await resolveKickoffJoin(ctx.id, ctx.learner.id)).toEqual({ kind: "go", url: LINK });
      expect(await resolveKickoffJoin(ctx.id, ctx.mentor.id)).toEqual({ kind: "go", url: LINK });
      actAs(ctx.learner);
      await expect(JoinKickoffPage({ params: Promise.resolve({ id: ctx.id }) })).rejects.toThrow(
        `REDIRECT:${LINK}`,
      );
    }
  });

  it("gives no link before it opens or after it closes", async () => {
    const early = await kickoff(20);
    expect(await resolveKickoffJoin(early.id, early.learner.id)).toMatchObject({ kind: "early" });
    expect(await resolveKickoffJoin(early.id, early.mentor.id)).toMatchObject({ kind: "early" });
    const over = await kickoff(-61);
    expect(await resolveKickoffJoin(over.id, over.learner.id)).toMatchObject({ kind: "over" });
  });

  it("tells a stranger, another mentor and a suspended mentor nothing", async () => {
    const ctx = await kickoff(5);
    const none = { kind: "not-found" };
    expect(await resolveKickoffJoin(ctx.id, (await createUser()).id)).toEqual(none);
    expect(await resolveKickoffJoin(ctx.id, (await otherMentor()).id)).toEqual(none);
    await db.mentorProfile.update({ where: { id: ctx.profile.id }, data: { status: "SUSPENDED" } });
    expect(await resolveKickoffJoin(ctx.id, ctx.mentor.id)).toEqual(none);
    expect(await resolveKickoffJoin(ctx.id, ctx.learner.id)).toMatchObject({ kind: "no-link" });
  });

  it("stops while a refund is open, and for good once it is paid", async () => {
    const ctx = await kickoff(5);
    await askForRefund(ctx);
    expect(await resolveKickoffJoin(ctx.id, ctx.learner.id)).toMatchObject({ kind: "on-hold" });
    expect(await resolveKickoffJoin(ctx.id, ctx.mentor.id)).toMatchObject({ kind: "on-hold" });
    await db.projectInstance.update({ where: { id: ctx.id }, data: { status: "REFUNDED" } });
    expect(await resolveKickoffJoin(ctx.id, ctx.learner.id)).toMatchObject({ kind: "closed" });
  });

  it("says so when there is no link, or a stored one is not a meeting link", async () => {
    for (const link of [null, "https://evil.example.test/meet"]) {
      const ctx = await kickoff(5, link);
      expect(await resolveKickoffJoin(ctx.id, ctx.learner.id)).toMatchObject({
        kind: "no-link",
        isStudent: true,
      });
    }
  });

  it("puts our address in the calendar, not the meeting link", async () => {
    const ctx = await kickoff(DAY);
    for (const person of [ctx.learner, ctx.mentor]) {
      expect(await findCalendarEvent("kickoff", ctx.id, person.id)).toMatchObject({
        url: expect.stringContaining(`/join/kickoff/${ctx.id}`),
      });
    }
  });
});

describe("arranging a kickoff", () => {
  it("lets the assigned mentor add and change the link, and tells the student about a change", async () => {
    const ctx = await kickoff(DAY, null);
    const save = (joinUrl: string) => setKickoffLink({ projectInstanceId: ctx.id, joinUrl });
    actAs(ctx.mentor);
    expect((await save("https://evil.example.test/meet"))?.validationErrors).toBeDefined();
    expect((await save(LINK))?.serverError).toBeUndefined();
    expect(await linkOf(ctx.id)).toBe(LINK);
    expect(await db.notification.count({ where: { userId: ctx.learner.id } })).toBe(0);

    actAs(ctx.admin);
    expect((await save(OTHER_LINK))?.serverError).toBeUndefined();
    expect(await linkOf(ctx.id)).toBe(OTHER_LINK);
    expect(await db.notification.count({ where: { userId: ctx.learner.id } })).toBe(1);
    // The audit log is permanent, so it never holds a link.
    const audit = await db.auditLogChange.findMany({ where: { field: "kickoffLink" } });
    expect(audit).toHaveLength(2);
    expect(JSON.stringify(audit)).not.toContain("https://");
  });

  it("refuses the student, a stranger and another mentor", async () => {
    const ctx = await kickoff(DAY);
    const projectInstanceId = ctx.id;
    for (const person of [ctx.learner, await createUser(), await otherMentor()]) {
      actAs(person);
      const link = await setKickoffLink({ projectInstanceId, joinUrl: OTHER_LINK });
      expect(link?.serverError).toContain("no project in progress");
      const time = await rescheduleKickoff({ projectInstanceId, kickoffAt: fromNow(2 * DAY) });
      expect(time?.serverError).toContain("Only a project in progress");
      const report = await recordKickoffOutcome({ projectInstanceId, outcome: "HELD" });
      expect(report?.serverError).toContain("no project in progress");
    }
    actAs(ctx.mentor);
    expect((await cancelKickoff({ projectInstanceId }))?.serverError).toContain("Admin access");
    expect(await linkOf(ctx.id)).toBe(LINK);
  });

  it("lets the mentor move it by the rules staff have, keeping the link", async () => {
    const ctx = await kickoff(3 * DAY);
    const projectInstanceId = ctx.id;
    const move = (days: number) =>
      rescheduleKickoff({ projectInstanceId, kickoffAt: fromNow(days * DAY) });
    actAs(ctx.mentor);
    expect((await move(2))?.serverError).toContain("only move later");
    expect((await move(400))?.serverError).toContain("next 30 days");
    expect((await move(5))?.serverError).toBeUndefined();
    expect(await db.notification.count({ where: { userId: ctx.learner.id } })).toBe(1);
    expect(await db.notification.count({ where: { userId: ctx.mentor.id } })).toBe(0);
    expect(await resolveKickoffJoin(ctx.id, ctx.learner.id, fromNow(3 * DAY))).toMatchObject({
      kind: "early",
    });
    expect(await resolveKickoffJoin(ctx.id, ctx.learner.id, fromNow(5 * DAY + 1))).toEqual({
      kind: "go",
      url: LINK,
    });

    await askForRefund(ctx);
    expect((await move(6))?.serverError).toContain("refund open");
  });

  it("closes a cancelled kickoff until it has a new time", async () => {
    const ctx = await kickoff(10);
    actAs(ctx.admin);
    expect((await cancelKickoff({ projectInstanceId: ctx.id }))?.serverError).toBeUndefined();
    expect(await resolveKickoffJoin(ctx.id, ctx.learner.id)).toMatchObject({ kind: "unscheduled" });
    const report = await recordKickoffOutcome({ projectInstanceId: ctx.id, outcome: "HELD" });
    expect(report?.serverError).toContain("time has come");
  });

  it("takes access and the link from a replaced mentor, and the new one adds their own", async () => {
    const ctx = await kickoff(10);
    const next = await otherMentor();
    actAs(ctx.admin);
    const replaced = await replaceMentor({
      projectInstanceId: ctx.id,
      mentorProfileId: next.profileId,
      reason: "UNAVAILABLE",
    });
    expect(replaced?.serverError).toBeUndefined();
    expect(await resolveKickoffJoin(ctx.id, ctx.mentor.id)).toEqual({ kind: "not-found" });
    expect(await resolveKickoffJoin(ctx.id, ctx.learner.id)).toMatchObject({ kind: "no-link" });
    actAs(ctx.mentor);
    const old = await setKickoffLink({ projectInstanceId: ctx.id, joinUrl: LINK });
    expect(old?.serverError).toContain("no project in progress");
    actAs(next);
    await setKickoffLink({ projectInstanceId: ctx.id, joinUrl: OTHER_LINK });
    expect(await resolveKickoffJoin(ctx.id, ctx.learner.id)).toEqual({ kind: "go", url: OTHER_LINK });
  });

  it("can be given its link when the mentor is assigned", async () => {
    const ctx = await boughtProject();
    await db.mentorAssignment.update({
      where: { id: ctx.assignment.id },
      data: { unassignedAt: new Date() },
    });
    actAs(ctx.admin);
    const assigned = await assignMentorToInstance({
      projectInstanceId: ctx.instance.id,
      mentorProfileId: ctx.profile.id,
      kickoffAt: fromNow(DAY),
      joinUrl: LINK,
    });
    expect(assigned?.serverError).toBeUndefined();
    expect(await linkOf(ctx.instance.id)).toBe(LINK);
  });

  it("reminds staff once a day of near kickoffs without a link", async () => {
    const ctx = await kickoff(DAY, null);
    await kickoff(DAY);
    await kickoff(5 * DAY, null);
    expect(await remindAboutKickoffLinks()).toEqual({ kickoffsWithoutLink: 1 });
    await remindAboutKickoffLinks();
    const title = "Kickoffs need a meeting link";
    expect(await db.notification.count({ where: { userId: ctx.admin.id, title } })).toBe(1);
  });
});

describe("reporting on a kickoff", () => {
  it("is done once by the mentor, corrected by staff, and pays no fee; only the mentor's absence reopens the refund", async () => {
    const ctx = await kickoff(-20);
    const projectInstanceId = ctx.id;
    const refundShare = async () =>
      projectRefund(
        await db.projectInstance.findUniqueOrThrow({
          where: { id: ctx.id },
          select: refundStateSelect,
        }),
        new Date(),
      ).share;
    expect(await refundShare()).toBe("HALF");
    actAs(ctx.mentor);
    const absent = await recordKickoffOutcome({ projectInstanceId, outcome: "STUDENT_ABSENT" });
    expect(absent?.serverError).toBeUndefined();
    expect(await refundShare()).toBe("HALF");
    const again = await recordKickoffOutcome({ projectInstanceId, outcome: "HELD" });
    expect(again?.serverError).toContain("already reported");
    expect(await db.notification.count({ where: { userId: ctx.learner.id } })).toBe(1);
    expect(await db.notification.count({ where: { userId: ctx.admin.id } })).toBe(1);

    actAs(ctx.admin);
    const fixed = await recordKickoffOutcome({ projectInstanceId, outcome: "MENTOR_ABSENT" });
    expect(fixed?.serverError).toBeUndefined();
    expect(await outcomeOf(ctx.id)).toBe("MENTOR_ABSENT");
    expect(await refundShare()).toBe("FULL");
    expect(await db.ledgerTransaction.count()).toBe(0);
  });

  it("waits for the time, and 15 minutes more for an absent student", async () => {
    const early = await kickoff(5);
    actAs(early.mentor);
    const tooSoon = await recordKickoffOutcome({ projectInstanceId: early.id, outcome: "HELD" });
    expect(tooSoon?.serverError).toContain("time has come");
    const started = await kickoff(-5);
    actAs(started.mentor);
    const impatient = await recordKickoffOutcome({
      projectInstanceId: started.id,
      outcome: "STUDENT_ABSENT",
    });
    expect(impatient?.serverError).toContain("Wait 15 minutes");
    expect(await outcomeOf(started.id)).toBeNull();
  });

  it("is not for a mentor who came after the kickoff", async () => {
    const ctx = await kickoff(-DAY);
    await db.mentorAssignment.update({
      where: { id: ctx.assignment.id },
      data: { assignedAt: new Date() },
    });
    actAs(ctx.mentor);
    const report = await recordKickoffOutcome({ projectInstanceId: ctx.id, outcome: "HELD" });
    expect(report?.serverError).toContain("after the kickoff");
  });

  it("the database refuses a plain http link and an outcome without a time", async () => {
    const ctx = await kickoff(DAY);
    const link = await db.mentorAssignment
      .update({ where: { id: ctx.assignment.id }, data: { kickoffUrl: "http://meet.google.com/a" } })
      .catch((err: unknown) => err);
    expect(databaseMessage(link)).toContain("mentor_assignments_kickoff_link");
    const outcome = await db.projectInstance
      .update({ where: { id: ctx.id }, data: { mentorKickoffAt: null, kickoffOutcome: "HELD" } })
      .catch((err: unknown) => err);
    expect(databaseMessage(outcome)).toContain("project_instances_kickoff_outcome_has_time");
  });
});
