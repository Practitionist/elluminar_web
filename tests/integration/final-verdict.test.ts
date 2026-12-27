import { afterEach, describe, expect, it, vi } from "vitest";

import { decideAppeal, requestAppeal } from "@/actions/appeals";
import { chooseMentorNamePublic, chooseScoresPublic } from "@/actions/consent";
import { grantReviewRound, replaceMentor } from "@/actions/mentor";
import { decideRefund, startRefund } from "@/actions/refunds";
import { finalizeProjectRun, reviewStepSubmission, submitStep } from "@/actions/project-work";
import { issueProjectCredential } from "@/lib/credentials/issue";
import { loadPublicCredential } from "@/lib/credentials/public-view";
import { REFUND_REVOKE_REASON } from "@/lib/credentials/revoke";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { DAILY_EMAIL_LIMIT, DIRECT_MAIL_RESERVE } from "@/lib/email/outbox";
import { formatIstDateTime } from "@/lib/ist";
import { loadVerdict } from "@/lib/learning/appeals";
import { isForeignKeyViolation } from "@/lib/prisma-error";
import { sweepReminders } from "@/lib/reminders";

import { databaseMessage } from "./support/database-error";
import { staffOn } from "./support/clock";
import { boughtProject, createUser, createVersion, handInForFinal, scoreAll, workShown } from "./support/fixtures";
import { actAs } from "./support/session";

/** The final marking, the public page of its credential, and the one appeal of a FAIL. */

const DAY = 86_400_000;
const PRIVATE_NOTE = "Private: the student struggled with the tests at first.";

async function ready() {
  const ctx = await boughtProject({
    run: {
      status: "IN_PROGRESS",
      startedAt: new Date(Date.now() - 12 * DAY),
      mentorKickoffAt: new Date(Date.now() - 10 * DAY),
      dueAt: new Date(Date.now() + 4 * DAY),
    },
  });
  await handInForFinal(ctx);
  return ctx;
}
type Ctx = Awaited<ReturnType<typeof ready>>;
type Scores = Awaited<ReturnType<typeof scoreAll>>;

async function mark(
  ctx: Ctx,
  decision: "PASS" | "FAIL",
  opts: { by?: Parameters<typeof actAs>[0]; scores?: Scores } = {},
) {
  const scores = opts.scores ?? (await scoreAll(ctx.projectRun.id, 80));
  const stepSubmissionIds = await workShown(ctx.projectRun.id);
  actAs(opts.by ?? ctx.mentor);
  return finalizeProjectRun({
    projectRunId: ctx.projectRun.id,
    decision,
    summary: PRIVATE_NOTE,
    scores,
    stepSubmissionIds,
  });
}
const reload = (ctx: Ctx) =>
  db.projectRun.findUniqueOrThrow({ where: { id: ctx.projectRun.id } });
const fees = () => db.ledgerTransaction.count({ where: { kind: "MENTOR_FEE" } });

async function anotherMentor() {
  const user = await createUser();
  const profile = await db.mentorProfile.create({
    data: { userId: user.id, headline: "Mentor", status: "ACTIVE" },
  });
  return { user, profile };
}

describe("the final marking", () => {
  it("needs a score for every criterion of the run's own guide, and computes the result", async () => {
    const ctx = await ready();
    const [works, reads] = await scoreAll(ctx.projectRun.id, 90);
    const missing = await mark(ctx, "PASS", { scores: [works!] });
    expect(missing?.serverError).toBe("Give every criterion a score. Missing: Reads well.");
    expect((await reload(ctx)).status).toBe("IN_PROGRESS");
    expect(await fees()).toBe(0);

    // The author changed the guide since: its new criterion is not this run's.
    const newer = await db.rubric.create({
      data: { name: "Newer", criteria: { create: { name: "New", weightBps: 10_000 } } },
      include: { criteria: true },
    });
    await createVersion(ctx.project, { rubricId: newer.id, steps: [] });
    const foreign = await mark(ctx, "PASS", {
      scores: [works!, reads!, { rubricCriterionId: newer.criteria[0]!.id, scoreBps: 1 }],
    });
    expect(foreign?.serverError).toContain("isn't in this project's marking guide");

    const done = await mark(ctx, "PASS", { scores: [works!, { ...reads!, scoreBps: 7000 }] });
    expect(done?.serverError).toBeUndefined();
    // 60% of 90 and 40% of 70.
    expect((await reload(ctx)).finalScoreBps).toBe(8200);
    const verdict = await db.projectReview.findFirstOrThrow({
      where: { kind: "MENTOR_FINAL" },
      include: { rubricScores: true },
    });
    expect(verdict).toMatchObject({ status: "COMPLETED", decision: "PASS", overallScoreBps: 8200 });
    expect(verdict.rubricScores).toHaveLength(2);
  });

  it("two at once: one counts, with one fee and one credential", async () => {
    const ctx = await ready();
    const scores = await scoreAll(ctx.projectRun.id, 80);
    const results = await Promise.all([
      mark(ctx, "PASS", { scores }),
      mark(ctx, "PASS", { scores }),
    ]);
    expect(results.filter((r) => r?.serverError)).toHaveLength(1);
    expect(await fees()).toBe(1);
    expect(await db.credential.count()).toBe(1);
  });

  it("every pass gets a credential, and nothing else does", async () => {
    const ctx = await ready();
    expect(await issueProjectCredential(ctx.projectRun.id)).toBeNull();
    await db.project.update({
      where: { id: ctx.project.id },
      data: { certificateEnabled: false },
    });
    await mark(ctx, "PASS");
    expect(await db.credential.count({ where: { projectRunId: ctx.projectRun.id } })).toBe(1);
    await Promise.all([1, 2, 3].map(() => issueProjectCredential(ctx.projectRun.id)));
    expect(await db.credential.count()).toBe(1);

    const failed = await ready();
    await mark(failed, "FAIL");
    expect(await issueProjectCredential(failed.projectRun.id)).toBeNull();
  });
});

describe("the email about a result", () => {
  const mail = vi.mocked(sendEmail);
  const sweep = async () => {
    mail.mockClear();
    await sweepReminders();
    await sweepReminders();
    return mail.mock.calls.map(([m]) => m).filter((m) => m.kind === "result");
  };

  it("goes out once per marking, with the day an appeal ends, and without score or words", async () => {
    const ctx = await ready();
    await mark(ctx, "FAIL");
    expect(await db.outboxEmail.count({ where: { kind: "final-marking" } })).toBe(1);
    const verdict = (await loadVerdict(db, ctx.projectRun.id))!;
    const [message, ...more] = await sweep();
    expect(more).toEqual([]);
    expect(message).toMatchObject({ to: ctx.learner.email });
    expect(message!.stop).toBeUndefined();
    expect(message!.text).toContain(formatIstDateTime(new Date(verdict.completedAt!.getTime() + 14 * DAY)));
    expect(message!.text).toContain(`/learn/projects/${ctx.projectRun.id}`);
    expect(`${message!.subject}${message!.text}`).not.toMatch(/Private|80 ?%|score/i);
    expect(await sweep()).toEqual([]);

    actAs(ctx.learner);
    const asked = await requestAppeal({
      projectRunId: ctx.projectRun.id,
      reason: "The tests do pass when they are run from the root folder.",
    });
    expect(asked?.serverError).toBeUndefined();
    const { id } = await db.verdictAppeal.findFirstOrThrow();
    actAs(await createUser({ role: "admin" }));
    const note = "The tests were read and did not run.";
    expect((await decideAppeal({ decision: "DECLINED", appealId: id, note }))?.serverError).toBeUndefined();
    const [decision, ...others] = await sweep();
    expect(others).toEqual([]);
    expect(decision!.subject).toContain("We decided your appeal");
    expect(decision!.text).not.toContain(note);
  });

  it("names no appeal after a pass, and is not held back when reminders have used their share", async () => {
    const ctx = await ready();
    const now = new Date();
    await db.outboxEmail.createMany({
      data: Array.from({ length: DAILY_EMAIL_LIMIT - DIRECT_MAIL_RESERVE }, () => ({
        kind: "live-class",
        aboutId: crypto.randomUUID(),
        aboutAt: now,
        userId: ctx.mentor.id,
        subject: "Earlier today",
        text: "",
        dueAt: now,
        usefulUntil: new Date(now.getTime() + 60_000),
        nextAttemptAt: now,
        status: "SENT" as const,
        attempts: 1,
        lastAttemptAt: now,
        sentAt: now,
      })),
    });
    await mark(ctx, "PASS");
    const [message, ...more] = await sweep();
    expect(more).toEqual([]);
    expect(message!.text).not.toContain("appeal");
  });
});

describe("a refund that staff start after a FAIL", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("takes no time to appeal from the student when it is stopped, and one they asked for would", async () => {
    const [held, plain] = [await ready(), await ready()];
    for (const ctx of [held, plain]) await mark(ctx, "FAIL");
    const staff = await createUser({ role: "ADMIN" });
    actAs(staff);
    expect((await startRefund({ orderItemId: held.item.id, reason: "The site was down for a week." }))?.serverError).toBeUndefined();
    const appeal = (ctx: typeof held) => {
      actAs(ctx.learner);
      return requestAppeal({ projectRunId: ctx.projectRun.id, reason: "The tests do pass when they are run from the root." });
    };
    expect((await appeal(held))?.serverError).toContain("doesn't count");

    await staffOn(new Date(Date.now() + 20 * DAY), staff);
    const { id: refundId } = await db.refund.findFirstOrThrow({ where: { orderItemId: held.item.id } });
    expect((await decideRefund({ refundId, decision: "REJECTED", reason: "It was meant for somebody else." }))?.serverError).toBeUndefined();
    expect((await appeal(held))?.serverError).toBeUndefined();
    expect((await appeal(plain))?.serverError).toContain("time to appeal ended");
  });
});

/** The hand-ins on record for each completed review, oldest review first. */
const onRecord = async (projectRunId: string) =>
  (
    await db.projectReview.findMany({
      where: { projectRunId, status: "COMPLETED" },
      orderBy: { completedAt: "asc" },
      include: { reviewedWork: true },
    })
  ).map((r) => ({ kind: r.kind, work: r.reviewedWork.map((w) => w.stepSubmissionId).sort() }));

describe("what a finished review was about", () => {
  it("is on record: the hand-in of a step review, and the latest of each step the mentor marks", async () => {
    const ctx = await boughtProject({
      version: { includedReviews: 3, moreSteps: [{ title: "Notes", isReviewCheckpoint: false }] },
      run: {
        status: "IN_PROGRESS",
        startedAt: new Date(Date.now() - 12 * DAY),
        mentorKickoffAt: new Date(Date.now() - 10 * DAY),
        dueAt: new Date(Date.now() + 4 * DAY),
      },
    });
    const handIn = async (projectStepId: string) => {
      actAs(ctx.learner);
      const done = await submitStep({ projectRunId: ctx.projectRun.id, projectStepId, notes: "My work" });
      return done!.data!.submissionId;
    };
    const first = await handIn(ctx.projectStep.id);
    const { id: projectReviewId } = await db.projectReview.findFirstOrThrow();
    actAs(ctx.mentor);
    const reviewed = await reviewStepSubmission({
      projectReviewId,
      decision: "CHANGES_REQUESTED",
      summary: "The tests are missing.",
    });
    expect(reviewed?.serverError).toBeUndefined();
    await handIn(ctx.version.steps[1]!.id);
    const second = await handIn(ctx.projectStep.id);
    const { id: secondReview } = await db.projectReview.findFirstOrThrow({ where: { status: "PENDING" } });
    actAs(ctx.mentor);
    await reviewStepSubmission({ projectReviewId: secondReview, decision: "APPROVED", summary: "All there now." });
    expect((await mark(ctx, "PASS"))?.serverError).toBeUndefined();

    // The self-check was on the mentor's page too, but it is not marked.
    expect(await onRecord(ctx.projectRun.id)).toEqual([
      { kind: "MENTOR_CHECKPOINT", work: [first] },
      { kind: "MENTOR_CHECKPOINT", work: [second] },
      { kind: "MENTOR_FINAL", work: [second] },
    ]);
  });

  it("never changes, and belongs to the same run", async () => {
    const ctx = await ready();
    await mark(ctx, "PASS");
    const row = await db.reviewedSubmission.findFirstOrThrow();
    const { projectReviewId, stepSubmissionId } = row;
    const where = { projectReviewId_stepSubmissionId: { projectReviewId, stepSubmissionId } };
    const refused = (pattern: RegExp) => (e: unknown) => pattern.test(databaseMessage(e));
    const other = await ready();
    const foreign = await db.stepSubmission.findFirstOrThrow({ where: { projectRunId: other.projectRun.id } });
    await expect(db.reviewedSubmission.delete({ where })).rejects.toSatisfy(refused(/not allowed/));
    await expect(
      db.reviewedSubmission.update({ where, data: { stepSubmissionId: foreign.id } }),
    ).rejects.toSatisfy(refused(/not allowed/));
    await expect(
      db.reviewedSubmission.create({ data: { ...row, stepSubmissionId: foreign.id } }),
    ).rejects.toSatisfy(refused(/not allowed/));

    const open = await db.projectReview.create({
      data: { projectRunId: other.projectRun.id, kind: "MENTOR_FINAL" },
    });
    const mine = { projectReviewId: open.id, stepSubmissionId: row.stepSubmissionId };
    for (const projectRunId of [ctx.projectRun.id, other.projectRun.id]) {
      await expect(db.reviewedSubmission.create({ data: { ...mine, projectRunId } })).rejects.toSatisfy(
        isForeignKeyViolation,
      );
    }
  });
});

describe("the public page", () => {
  async function passed() {
    const ctx = await ready();
    await mark(ctx, "PASS");
    const credential = await db.credential.findFirstOrThrow({
      where: { projectRunId: ctx.projectRun.id },
    });
    const view = async () => (await loadPublicCredential(credential.verificationCode))!;
    return { ...ctx, credential, view };
  }

  it("shows the project and the scores, and nothing private", async () => {
    const ctx = await passed();
    const view = await ctx.view();
    expect(view).toMatchObject({
      title: ctx.project.title,
      grade: "80%",
      revoked: null,
      project: { brief: "The brief", includedReviews: 2, mentorName: null, scoresHidden: false },
    });
    expect(view.project!.criteria.map(({ name, weightBps, score }) => [name, weightBps, score])).toEqual(
      [
        ["Works", 6000, { percent: "80%", level: "Meets" }],
        ["Reads well", 4000, { percent: "80%", level: "Meets" }],
      ],
    );
    const text = JSON.stringify(view);
    for (const secret of [PRIVATE_NOTE, ctx.learner.email, ctx.mentor.email, ctx.mentor.name]) {
      expect(text).not.toContain(secret);
    }
  });

  it("the student hides the scores, and nobody else can choose for them", async () => {
    const ctx = await passed();
    const choose = (show: boolean) => chooseScoresPublic({ credentialId: ctx.credential.id, show });
    actAs(ctx.mentor);
    expect((await choose(false))?.serverError).toBe("Credential not found.");
    expect((await ctx.view()).grade).toBe("80%");
    actAs(ctx.learner);
    expect((await choose(false))?.serverError).toBeUndefined();
    const hidden = await ctx.view();
    expect(hidden.grade).toBeNull();
    expect(hidden.project).toMatchObject({ scoresHidden: true });
    expect(JSON.stringify(hidden)).not.toContain("80%");
  });

  it("names the mentor only while the mentor agrees", async () => {
    const ctx = await passed();
    const name = async () => (await ctx.view()).project!.mentorName;
    actAs(ctx.learner);
    expect((await chooseMentorNamePublic({ show: true }))?.serverError).toContain("Only a mentor");
    actAs(ctx.mentor);
    await chooseMentorNamePublic({ show: true });
    expect(await name()).toBe(ctx.mentor.name);
    await chooseMentorNamePublic({ show: false });
    expect(await name()).toBeNull();
    expect(await db.consentRecord.count({ where: { purpose: "MENTOR_NAME_PUBLIC" } })).toBe(2);
  });

  it("shows the brief only while the project's own page is open to the public", async () => {
    const ctx = await passed();
    const brief = async () => (await ctx.view()).project!.brief;
    const set = (data: Parameters<typeof db.product.update>[0]["data"]) =>
      db.product.update({ where: { id: ctx.project.id }, data });
    await set({ visibility: "STUDIO_PAGE_ONLY" });
    expect(await brief()).toBe("The brief");
    await set({ visibility: "PRIVATE" });
    expect(await brief()).toBe("");
    await set({ visibility: "MARKETPLACE", status: "DRAFT" });
    expect(await brief()).toBe("");
    await set({ status: "PUBLISHED" });
    await db.organization.update({ where: { id: ctx.tenant.id }, data: { status: "SUSPENDED" } });
    expect(await brief()).toBe("");
  });

  it("does not name a holder whose account was erased", async () => {
    const ctx = await passed();
    await db.user.update({ where: { id: ctx.learner.id }, data: { erasedAt: new Date() } });
    const view = await ctx.view();
    expect(view.holderName).toBe("Name removed");
    expect(JSON.stringify(view)).not.toContain(ctx.learner.name);
  });

  it("a revoked credential says so without the reason or the scores; a refund is named", async () => {
    const ctx = await passed();
    const revoke = (revokeReason: string) =>
      db.credential.update({
        where: { id: ctx.credential.id },
        data: { revokedAt: new Date(), revokeReason },
      });
    await revoke("Copied from a classmate");
    const view = await ctx.view();
    expect(view).toMatchObject({ grade: null, project: null, revoked: { refunded: false } });
    expect(JSON.stringify(view)).not.toContain("classmate");
    await revoke(REFUND_REVOKE_REASON);
    expect((await ctx.view()).revoked!.refunded).toBe(true);
  });

  it("a credential from before scores were kept still shows, with its overall result", async () => {
    const ctx = await ready();
    await db.projectRun.update({
      where: { id: ctx.projectRun.id },
      data: { status: "PASSED", completedAt: new Date(), finalScoreBps: 8600 },
    });
    const credential = await issueProjectCredential(ctx.projectRun.id);
    const view = await loadPublicCredential(credential!.verificationCode.toLowerCase());
    expect(view).toMatchObject({ grade: "86%", project: { criteria: [], mentorName: null } });
    expect(await loadPublicCredential("NONE-NONE-NONE")).toBeNull();
  });
});

describe("an appeal", () => {
  const appeal = (ctx: Ctx, by: Parameters<typeof actAs>[0] = ctx.learner) => {
    actAs(by);
    return requestAppeal({
      projectRunId: ctx.projectRun.id,
      reason: "The tests I handed in were not counted.",
    });
  };
  const theAppeal = () => db.verdictAppeal.findFirstOrThrow();
  async function appealed() {
    const ctx = await ready();
    await mark(ctx, "FAIL");
    // A newer version on sale changes nothing: the appeal and the new marking are about the run's own.
    const newer = await db.rubric.create({
      data: { name: "Newer", criteria: { create: { name: "New", weightBps: 10_000 } } },
    });
    await createVersion(ctx.project, {
      rubricId: newer.id,
      includedReviews: 5,
      steps: [{ title: "Newer", isReviewCheckpoint: true }],
    });
    expect((await appeal(ctx))?.serverError).toBeUndefined();
    return { ...ctx, appealId: (await theAppeal()).id };
  }
  const accept = (ctx: Ctx & { appealId: string }, mentorProfileId: string) => {
    actAs(ctx.admin);
    return decideAppeal({ decision: "ACCEPTED", appealId: ctx.appealId, mentorProfileId });
  };

  it("is asked once, by the student, in time, and only for a FAIL", async () => {
    const ctx = await ready();
    expect((await appeal(ctx))?.serverError).toContain("did not pass");
    await mark(ctx, "FAIL");
    expect((await appeal(ctx, ctx.mentor))?.serverError).toBe("Project not found.");
    const both = await Promise.all([appeal(ctx), appeal(ctx)]);
    expect(both.filter((r) => r?.serverError)).toHaveLength(1);
    expect(await db.verdictAppeal.count()).toBe(1);

    const pass = await ready();
    await mark(pass, "PASS");
    expect((await appeal(pass))?.serverError).toContain("did not pass");
  });

  it("waits for staff: until then no other review is allowed", async () => {
    const ctx = await appealed();
    actAs(ctx.learner);
    const own = await decideAppeal({
      decision: "DECLINED",
      appealId: ctx.appealId,
      note: "I would rather not say why.",
    });
    expect(own?.serverError).toBe("Admin access required.");
    actAs(ctx.admin);
    const grant = () =>
      grantReviewRound({ projectRunId: ctx.projectRun.id, extraReviews: 0, reopen: true });
    expect((await grant())?.serverError).toContain("Decide the appeal first");
    const declined = await decideAppeal({
      decision: "DECLINED",
      appealId: ctx.appealId,
      note: "The tests were read and did not run.",
    });
    expect(declined?.serverError).toBeUndefined();
    expect(await reload(ctx)).toMatchObject({ status: "FAILED", extraReviews: 0 });
    expect(await fees()).toBe(1);
    // The usual way back stays open.
    expect((await grant())?.serverError).toBeUndefined();
  });

  it("accepted: a different mentor marks the same work, is paid, and the new verdict replaces the old", async () => {
    const ctx = await appealed();
    const second = await anotherMentor();
    expect((await accept(ctx, ctx.profile.id))?.serverError).toContain("under appeal");
    const results = await Promise.all([
      accept(ctx, second.profile.id),
      accept(ctx, second.profile.id),
    ]);
    expect(results.filter((r) => r?.serverError)).toHaveLength(1);
    expect(await reload(ctx)).toMatchObject({
      status: "IN_PROGRESS",
      extraReviews: 1,
      finalScoreBps: null,
    });

    // The work stays as it was, and the first mentor is out.
    actAs(ctx.learner);
    const more = await submitStep({
      projectRunId: ctx.projectRun.id,
      projectStepId: ctx.projectStep.id,
      notes: "Better work",
    });
    expect(more?.serverError).toContain("can't be changed now");
    expect((await mark(ctx, "PASS"))?.serverError).toContain("not the mentor");
    const third = await anotherMentor();
    actAs(ctx.admin);
    const swap = (mentorProfileId: string) =>
      replaceMentor({
        projectRunId: ctx.projectRun.id,
        mentorProfileId,
        reason: "UNAVAILABLE",
      });
    expect((await swap(ctx.profile.id))?.serverError).toContain("under appeal");
    expect((await swap(third.profile.id))?.serverError).toBeUndefined();

    expect((await mark(ctx, "PASS", { by: third.user }))?.serverError).toBeUndefined();
    const finals = await db.projectReview.findMany({
      where: { kind: "MENTOR_FINAL" },
      orderBy: { createdAt: "asc" },
    });
    expect(finals.map((f) => [f.decision, f.reviewerId])).toEqual([
      ["FAIL", ctx.mentor.id],
      ["PASS", third.user.id],
    ]);
    expect(finals[1]!.supersedesReviewId).toBe(finals[0]!.id);
    const [firstWork, secondWork] = await onRecord(ctx.projectRun.id);
    expect(firstWork!.work).toHaveLength(1);
    expect(secondWork).toEqual(firstWork);
    expect(await fees()).toBe(2);
    expect(await db.credential.count({ where: { revokedAt: null } })).toBe(1);
    // The public page tells nothing of the first marking.
    const { verificationCode } = await db.credential.findFirstOrThrow();
    expect(JSON.stringify(await loadPublicCredential(verificationCode))).not.toMatch(/fail|appeal/i);
  });

  it("the database refuses a new marking about other work than the first one", async () => {
    const ctx = await appealed();
    const second = await anotherMentor();
    await accept(ctx, second.profile.id);
    // Not possible in the application: a hand-in that appears while the work is marked again.
    const later = await db.stepSubmission.create({
      data: {
        projectRunId: ctx.projectRun.id,
        projectVersionId: ctx.version.id,
        projectStepId: ctx.projectStep.id,
        attemptNo: 2,
      },
    });
    const failed = await db.projectReview.findFirstOrThrow({ include: { reviewedWork: true } });
    const assignment = await db.mentorAssignment.findFirstOrThrow({
      where: { mentorProfileId: second.profile.id },
    });
    const same = failed.reviewedWork.map((w) => w.stepSubmissionId);
    const markAgain = (work: string[]) =>
      db.$transaction(async (tx) => {
        const { id } = await tx.projectReview.create({
          data: {
            projectRunId: ctx.projectRun.id,
            kind: "MENTOR_FINAL",
            reviewerId: second.user.id,
            mentorAssignmentId: assignment.id,
            supersedesReviewId: failed.id,
            reviewedWork: { create: work.map((stepSubmissionId) => ({ stepSubmissionId })) },
          },
        });
        await tx.projectReview.update({
          where: { id },
          data: { status: "COMPLETED", decision: "PASS", completedAt: new Date() },
        });
      });
    const sameWork = (e: unknown) => /same hand-ins/.test(databaseMessage(e));
    for (const work of [[later.id], [...same, later.id], []]) {
      await expect(markAgain(work)).rejects.toSatisfy(sameWork);
    }
    await expect(markAgain(same)).resolves.toBeUndefined();
  });

  it("a second FAIL needs no wait for the due date, and is final", async () => {
    const ctx = await appealed();
    const second = await anotherMentor();
    // Work still waiting for a step review when it was failed is judged now.
    await db.stepSubmission.updateMany({ data: { status: "IN_REVIEW" } });
    await accept(ctx, second.profile.id);
    expect((await db.stepSubmission.findFirstOrThrow()).status).toBe("SUBMITTED");
    expect((await mark(ctx, "FAIL", { by: second.user }))?.serverError).toBeUndefined();
    expect((await appeal(ctx))?.serverError).toContain("result of an appeal");
    expect(await db.verdictAppeal.count()).toBe(1);
  });

  it("is not accepted when the money was taken back, or for the student to mark their own work", async () => {
    const ctx = await appealed();
    const own = await db.mentorProfile.create({
      data: { userId: ctx.learner.id, headline: "Mentor", status: "ACTIVE" },
    });
    expect((await accept(ctx, own.id))?.serverError).toContain("their own project");
    const second = await anotherMentor();
    await db.orderItem.update({
      where: { id: ctx.item.id },
      data: { fulfillmentStatus: "REFUNDED" },
    });
    expect((await accept(ctx, second.profile.id))?.serverError).toContain("refunded or has ended");
    expect((await theAppeal()).status).toBe("OPEN");
  });

  it("the person who gave the marking can accept the appeal, but not decline it", async () => {
    const ctx = await appealed();
    const second = await anotherMentor();
    // The same person is a mentor and staff: signed in as staff, with the mentor's own account.
    const marker = await createUser({ role: "admin" });
    const other = await ready();
    await db.mentorProfile.update({ where: { id: other.profile.id }, data: { userId: marker.id } });
    await mark(other, "FAIL", { by: marker });
    await appeal(other);
    const { id } = await db.verdictAppeal.findFirstOrThrow({
      where: { projectReview: { projectRunId: other.projectRun.id } },
    });
    actAs(marker);
    const note = "The tests were read and did not run.";
    const declined = await decideAppeal({ decision: "DECLINED", appealId: id, note });
    expect(declined?.serverError).toContain("You gave this final marking");
    expect(await db.verdictAppeal.count({ where: { status: "OPEN" } })).toBe(2);
    // Sending the work back to the first marker is refused as for anyone.
    const same = { decision: "ACCEPTED" as const, appealId: id };
    const own = await decideAppeal({ ...same, mentorProfileId: other.profile.id });
    expect(own?.serverError).toContain("under appeal");
    const sent = await decideAppeal({ ...same, mentorProfileId: second.profile.id });
    expect(sent?.serverError).toBeUndefined();
    expect((await reload(other)).status).toBe("IN_PROGRESS");
    const fine = await decideAppeal({ decision: "DECLINED", appealId: ctx.appealId, note });
    expect(fine?.serverError).toBeUndefined();
  });

  it("work that was sent back can pass after an accepted appeal", async () => {
    const ctx = await ready();
    await db.stepSubmission.updateMany({ data: { status: "CHANGES_REQUESTED" } });
    await db.projectRun.update({
      where: { id: ctx.projectRun.id },
      data: { dueAt: new Date(Date.now() - DAY) },
    });
    await mark(ctx, "FAIL");
    await appeal(ctx);
    const second = await anotherMentor();
    const accepted = await accept({ ...ctx, appealId: (await theAppeal()).id }, second.profile.id);
    expect(accepted?.serverError).toBeUndefined();
    expect((await mark(ctx, "PASS", { by: second.user }))?.serverError).toBeUndefined();
    expect((await reload(ctx)).status).toBe("PASSED");
  });

  it("work never handed in cannot be appealed: staff allow another review instead", async () => {
    const ctx = await ready();
    await db.stepSubmission.deleteMany();
    await db.projectRun.update({
      where: { id: ctx.projectRun.id },
      data: { dueAt: new Date(Date.now() - DAY) },
    });
    await mark(ctx, "FAIL");
    expect((await appeal(ctx))?.serverError).toMatch(/never handed in.*M1.*Contact support/);
    expect(await db.verdictAppeal.count()).toBe(0);
    actAs(ctx.admin);
    const granted = await grantReviewRound({ projectRunId: ctx.projectRun.id, extraReviews: 0, reopen: true });
    expect(granted?.serverError).toBeUndefined();
    actAs(ctx.learner);
    const handedIn = await submitStep({
      projectRunId: ctx.projectRun.id,
      projectStepId: ctx.projectStep.id,
      notes: "Here it is.",
    });
    expect(handedIn?.serverError).toBeUndefined();
  });

  it("is not asked once the payment was taken back, or while a refund is open", async () => {
    const ctx = await ready();
    await mark(ctx, "FAIL");
    const paid = (fulfillmentStatus: "REFUNDED" | "FULFILLED") =>
      db.orderItem.update({ where: { id: ctx.item.id }, data: { fulfillmentStatus } });
    await paid("REFUNDED");
    expect((await appeal(ctx))?.serverError).toContain("refunded or has ended");
    await paid("FULFILLED");
    const payment = await db.payment.findFirstOrThrow({ where: { orderId: ctx.item.orderId } });
    const refund = await db.refund.create({
      data: {
        paymentId: payment.id,
        orderItemId: ctx.item.id,
        kind: "ITEM",
        amountMinor: ctx.item.totalMinor,
        currency: "INR",
        reason: "OTHER",
        status: "REQUESTED",
        requestedById: ctx.learner.id,
      },
    });
    expect((await appeal(ctx))?.serverError).toContain("we decide that first");
    await db.refund.update({ where: { id: refund.id }, data: { status: "REJECTED" } });
    expect((await appeal(ctx))?.serverError).toBeUndefined();
  });

  it("the database keeps a decision, and refuses an appeal of anything but a failed marking", async () => {
    const ctx = await appealed();
    actAs(ctx.admin);
    await decideAppeal({
      decision: "DECLINED",
      appealId: ctx.appealId,
      note: "The tests were read and did not run.",
    });
    const where = { id: ctx.appealId };
    const refused = (pattern: RegExp) => (e: unknown) => pattern.test(databaseMessage(e));
    await expect(
      db.verdictAppeal.update({ where, data: { status: "ACCEPTED" } }),
    ).rejects.toSatisfy(refused(/final/));
    await expect(
      db.verdictAppeal.update({ where, data: { decisionNote: "Another reason." } }),
    ).rejects.toSatisfy(refused(/final/));
    // The student's own words can be blanked for an erasure request.
    await expect(
      db.verdictAppeal.update({ where, data: { reason: "" } }),
    ).resolves.toMatchObject({ reason: "" });
    await expect(db.verdictAppeal.delete({ where })).rejects.toSatisfy(refused(/not allowed/));

    const pass = await ready();
    await mark(pass, "PASS");
    const { id } = await db.projectReview.findFirstOrThrow({ where: { decision: "PASS" } });
    await expect(
      db.verdictAppeal.create({ data: { projectReviewId: id, reason: "x" } }),
    ).rejects.toSatisfy(refused(/failed final marking/));
  });
});
