import { describe, expect, it } from "vitest";

import { recordKickoffOutcome, setKickoffLink } from "@/actions/kickoff";
import {
  assignMentorToRun,
  cancelKickoff,
  markMentorUnavailable,
  replaceMentor,
  rescheduleKickoff,
} from "@/actions/mentor";
import type { CallOutcome } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { callsWith, currentCall, loadCalls } from "@/lib/learning/calls";
import { listStudentClasses, resolveJoin } from "@/lib/learning/live-access";
import { endRunWork } from "@/lib/learning/project-runs";

import { databaseMessage } from "./support/database-error";
import { boughtProject, createUser, withoutGuards } from "./support/fixtures";
import { actAs } from "./support/session";

/** Every planned kickoff is a row, and the rows say the same as the columns on the project. */

const LINK = "https://meet.google.com/abc-defg-hij";
const DAY = 86_400_000;
const inDays = (days: number) => new Date(Date.now() + days * DAY);

/** A bought project whose mentor is assigned through the action, with a kickoff in 3 days. */
async function assigned() {
  const ctx = await boughtProject();
  await db.mentorAssignment.update({ where: { id: ctx.assignment.id }, data: { unassignedAt: new Date() } });
  actAs(ctx.admin);
  const result = await assignMentorToRun({
    projectRunId: ctx.projectRun.id,
    mentorProfileId: ctx.profile.id,
    kickoffAt: inDays(3),
  });
  expect(result?.serverError).toBeUndefined();
  return { ...ctx, id: ctx.projectRun.id };
}
type Ctx = Awaited<ReturnType<typeof assigned>>;

const rows = (id: string) => loadCalls(db, id, "KICKOFF");
const outcomes = async (id: string) => (await rows(id)).map((call) => call.outcome);

/** What the rows say in the terms of the project's columns. */
async function agree(id: string) {
  const calls = await rows(id);
  const current = calls.at(-1)?.outcome === "CANCELLED" ? callsWith(calls, "HELD").at(-1) : currentCall(calls);
  const missedBy = (outcome: CallOutcome) =>
    callsWith(calls, outcome).find((call) => call !== current)?.scheduledStartAt ?? null;
  expect(await db.projectRun.findUniqueOrThrow({ where: { id } })).toMatchObject({
    mentorKickoffAt: current?.scheduledStartAt ?? null,
    kickoffOutcome: current?.outcome ?? null,
    mentorMissedKickoffAt: missedBy("MENTOR_ABSENT"),
    studentMissedKickoffAt: missedBy("STUDENT_ABSENT"),
  });
}

/** Lets the time of the planned kickoff pass, for its row and for the project. */
async function passKickoff(ctx: Ctx) {
  const passed = new Date(Date.now() - DAY / 2);
  await withoutGuards(async (tx) => {
    await tx.liveSession.updateMany({
      where: { projectRunId: ctx.id, outcome: null },
      data: { scheduledStartAt: passed, scheduledEndAt: new Date(passed.getTime() + 3_600_000) },
    });
    await tx.projectRun.update({ where: { id: ctx.id }, data: { mentorKickoffAt: passed } });
    await tx.mentorAssignment.updateMany({ where: { projectRunId: ctx.id }, data: { assignedAt: inDays(-5) } });
  });
}

async function ok(action: Promise<{ serverError?: string } | undefined>) {
  expect((await action)?.serverError).toBeUndefined();
}
const move = (ctx: Ctx, days: number) => ok(rescheduleKickoff({ projectRunId: ctx.id, kickoffAt: inDays(days) }));
const report = (ctx: Ctx, outcome: "HELD" | "MENTOR_ABSENT" | "STUDENT_ABSENT") =>
  ok(recordKickoffOutcome({ projectRunId: ctx.id, outcome }));

describe("the record of a kickoff", () => {
  it("keeps every time that was planned and says what became of it", async () => {
    const ctx = await assigned();
    expect(await outcomes(ctx.id)).toEqual([null]);
    await ok(setKickoffLink({ projectRunId: ctx.id, joinUrl: LINK }));
    await move(ctx, 4);
    expect(await outcomes(ctx.id)).toEqual(["MOVED", null]);
    await agree(ctx.id);

    await passKickoff(ctx);
    await report(ctx, "MENTOR_ABSENT");
    await agree(ctx.id);
    await move(ctx, 2);
    await agree(ctx.id);
    await passKickoff(ctx);
    await report(ctx, "HELD");
    expect(await outcomes(ctx.id)).toEqual(["MOVED", "MENTOR_ABSENT", "HELD"]);
    await agree(ctx.id);

    const calls = await db.liveSession.findMany({ where: { projectRunId: ctx.id } });
    for (const call of calls) {
      expect(call).toMatchObject({
        purpose: "KICKOFF",
        hostId: ctx.mentor.id,
        joinUrl: LINK,
        outcomeById: ctx.admin.id,
        outcomeAt: expect.any(Date),
      });
    }
  });

  it("follows a cancellation, and a correction by staff", async () => {
    const ctx = await assigned();
    const { mentorKickoffAt } = await db.projectRun.findUniqueOrThrow({ where: { id: ctx.id } });
    await ok(cancelKickoff({ projectRunId: ctx.id, kickoffAt: mentorKickoffAt! }));
    await agree(ctx.id);
    await move(ctx, 5);
    await passKickoff(ctx);
    await report(ctx, "MENTOR_ABSENT");
    await move(ctx, 3);
    // It was held after all, so the new one is off.
    await report(ctx, "HELD");
    expect(await outcomes(ctx.id)).toEqual(["CANCELLED", "HELD", "CANCELLED"]);
    await agree(ctx.id);
  });

  it("starts a new row with a new mentor, also at the same time", async () => {
    const ctx = await assigned();
    await ok(setKickoffLink({ projectRunId: ctx.id, joinUrl: LINK }));
    await ok(markMentorUnavailable({ projectRunId: ctx.id, reason: "UNAVAILABLE" }));
    const user = await createUser();
    const profile = await db.mentorProfile.create({ data: { userId: user.id, headline: "Next", status: "ACTIVE" } });
    await ok(replaceMentor({ projectRunId: ctx.id, mentorProfileId: profile.id }));
    const [first, second] = await db.liveSession.findMany({
      where: { projectRunId: ctx.id },
      orderBy: { createdAt: "asc" },
    });
    expect(first).toMatchObject({ outcome: "MOVED", hostId: ctx.mentor.id });
    expect(second).toMatchObject({
      outcome: null,
      hostId: user.id,
      joinUrl: null,
      replacesSessionId: first!.id,
      scheduledStartAt: first!.scheduledStartAt,
    });
    await agree(ctx.id);
  });

  it("is written first for a project that has its kickoff only in its columns", async () => {
    const ctx = await boughtProject({
      run: { status: "IN_PROGRESS", startedAt: inDays(-9), mentorKickoffAt: inDays(-1), mentorMissedKickoffAt: inDays(-4) },
    });
    expect(await rows(ctx.projectRun.id)).toEqual([]);
    actAs(ctx.admin);
    await ok(recordKickoffOutcome({ projectRunId: ctx.projectRun.id, outcome: "HELD" }));
    expect(await outcomes(ctx.projectRun.id)).toEqual(["MENTOR_ABSENT", "HELD"]);
    await agree(ctx.projectRun.id);
  });

  it("is off when the project ends, by nobody's click", async () => {
    const ctx = await assigned();
    await db.$transaction((tx) => endRunWork(tx, [ctx.id]));
    expect(await db.liveSession.findFirstOrThrow({ where: { projectRunId: ctx.id } })).toMatchObject({
      outcome: "CANCELLED",
      outcomeById: null,
      status: "CANCELLED",
    });
  });

  it("is no class: it is in nobody's list of classes and has no address of its own", async () => {
    const ctx = await assigned();
    await ok(setKickoffLink({ projectRunId: ctx.id, joinUrl: LINK }));
    const { id } = await db.liveSession.findFirstOrThrow({ where: { projectRunId: ctx.id } });
    expect(await listStudentClasses(ctx.learner.id)).toEqual([]);
    for (const isPlatformAdmin of [false, true]) {
      expect(await resolveJoin(id, ctx.learner.id, { isPlatformAdmin })).toEqual({ kind: "not-found" });
    }
  });
});

describe("the database refuses", () => {
  it("a call that moves, a changed ending, a second planned one, and one without its mentor or its reporter", async () => {
    const ctx = await assigned();
    const call = await db.liveSession.findFirstOrThrow({ where: { projectRunId: ctx.id }, select: { id: true } });
    const copy = await db.liveSession.findUniqueOrThrow({
      where: { id: call.id },
      omit: { id: true, createdAt: true, updatedAt: true },
    });
    const refusal = async (write: Promise<unknown>) =>
      databaseMessage(await write.then(() => null, (err: unknown) => err));
    const set = (data: Parameters<typeof db.liveSession.update>[0]["data"]) =>
      refusal(db.liveSession.update({ where: { id: call.id }, data }));

    expect(await set({ scheduledStartAt: inDays(2.9) })).toContain("does not move");
    expect(await set({ outcome: "HELD", outcomeAt: new Date(), status: "ENDED" })).toContain("call_outcome_complete");
    expect(await refusal(db.liveSession.delete({ where: { id: call.id } }))).toContain("not allowed");
    expect(await refusal(db.liveSession.create({ data: copy }))).not.toBe("");
    expect(
      await refusal(db.liveSession.create({ data: { ...copy, joinUrl: LINK, mentorAssignmentId: null } })),
    ).toContain("call_has_mentor");

    await db.liveSession.update({
      where: { id: call.id },
      data: { outcome: "MOVED", outcomeAt: new Date(), outcomeById: ctx.admin.id, status: "CANCELLED" },
    });
    expect(await set({ outcome: "HELD", status: "ENDED" })).toContain("is final");
    // The chain has one beginning.
    expect(await refusal(db.liveSession.create({ data: copy }))).not.toBe("");
  });
});
