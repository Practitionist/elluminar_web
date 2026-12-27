import { describe, expect, it } from "vitest";

import { deleteQuizQuestion, upsertLesson, upsertQuizQuestion } from "@/actions/course";
import { startQuizAttempt, submitQuizAttempt } from "@/actions/learning";
import { submitProjectForReview } from "@/actions/projects";
import { acceptInvitation } from "@/actions/tenant";
import { createOrgInvitation } from "@/lib/auth/organizations";
import { ORGANIZATION_NOTICE_KEY } from "@/lib/consent/organization-notice";
import { db } from "@/lib/db";

import {
  createCourse,
  createTenant,
  createUser,
  createVersion,
  enrol,
  type TestUser,
} from "./support/fixtures";
import { actAs } from "./support/session";

/** A creator course whose one lesson is a QUIZ, plus an enrolled learner. */
async function quizSetup(questionCount = 1) {
  const { tenant, owner } = await createTenant();
  const { course, lesson } = await createCourse(tenant.id);
  await db.lesson.update({ where: { id: lesson.id }, data: { type: "QUIZ" } });
  const quiz = await db.quiz.create({
    data: { organizationId: tenant.id, lessonId: lesson.id, title: "Quiz", passBps: 5000 },
  });
  const questions = [];
  for (let i = 0; i < questionCount; i++) {
    questions.push(
      await db.quizQuestion.create({
        data: {
          organizationId: tenant.id,
          quizId: quiz.id,
          type: i % 2 === 0 ? "SINGLE_CHOICE" : "MULTI_CHOICE",
          prompt: `Q${i}`,
          position: i,
          options: {
            create: [
              { position: 0, label: "A", isCorrect: true },
              { position: 1, label: "B", isCorrect: i % 2 === 1 },
              { position: 2, label: "C", isCorrect: false },
            ],
          },
        },
        include: { options: { orderBy: { position: "asc" } } },
      }),
    );
  }
  const learner = await createUser();
  await enrol(learner, course.id);
  const base = { tenantSlug: tenant.slug, courseId: course.id, quizId: quiz.id };
  return { tenant, owner, course, lesson, quiz, questions, learner, base };
}

async function answerOnce(
  learner: TestUser,
  courseId: string,
  lessonId: string,
  answers: Record<string, number | number[]>,
) {
  actAs(learner);
  const started = await startQuizAttempt({ courseId, lessonId });
  const attemptId = started!.data!.attemptId;
  const submitted = await submitQuizAttempt({ attemptId, answers });
  expect(submitted?.serverError).toBeUndefined();
  return { attemptId, result: submitted!.data! };
}

describe("quiz submit writes answers in bulk", () => {
  it("grades a long quiz and stores every answer and selection", async () => {
    const q = await quizSetup(30);
    const answers = Object.fromEntries(
      q.questions.map((question, i) => [question.id, i % 2 === 0 ? 0 : [0, 1]]),
    );
    const { attemptId, result } = await answerOnce(q.learner, q.course.id, q.lesson.id, answers);

    expect(result.score).toBe(30);
    expect(result.passed).toBe(true);
    const rows = await db.quizAnswer.findMany({
      where: { attemptId },
      include: { selections: { include: { option: true } } },
    });
    expect(rows).toHaveLength(30);
    for (const row of rows) {
      const question = q.questions.find((x) => x.id === row.questionId)!;
      expect(row.isCorrect).toBe(true);
      expect(row.selections.every((s) => s.option.questionId === question.id)).toBe(true);
      expect(row.selections).toHaveLength(question.type === "SINGLE_CHOICE" ? 1 : 2);
    }
  });

  it("stores an unanswered question with no selections", async () => {
    const q = await quizSetup(2);
    const { attemptId } = await answerOnce(q.learner, q.course.id, q.lesson.id, {});
    expect(await db.quizAnswer.count({ where: { attemptId } })).toBe(2);
    expect(await db.quizAnswerSelection.count()).toBe(0);
  });
});

describe("quiz authoring", () => {
  it("refuses a single-choice key with several or out-of-range correct options", async () => {
    const q = await quizSetup();
    actAs(q.owner);
    const common = { ...q.base, type: "SINGLE_CHOICE" as const, prompt: "P", options: ["A", "B"] };
    expect((await upsertQuizQuestion({ ...common, correctIndexes: [0, 1] }))?.serverError).toBe(
      "Mark exactly one correct option.",
    );
    expect((await upsertQuizQuestion({ ...common, correctIndexes: [5] }))?.serverError).toMatch(
      /doesn't exist/,
    );
    expect(
      (await upsertQuizQuestion({ ...common, type: "MULTI_CHOICE", correctIndexes: [] }))
        ?.serverError,
    ).toBe("Mark at least one correct option.");
    expect(await db.quizQuestion.count({ where: { quizId: q.quiz.id } })).toBe(1);
  });

  it("replaces the options of an unanswered question", async () => {
    const q = await quizSetup();
    actAs(q.owner);
    const res = await upsertQuizQuestion({
      ...q.base,
      questionId: q.questions[0]!.id,
      type: "SINGLE_CHOICE",
      prompt: "New",
      options: ["X", "Y"],
      correctIndexes: [1],
    });
    expect(res?.serverError).toBeUndefined();
    const options = await db.quizOption.findMany({
      where: { questionId: q.questions[0]!.id },
      orderBy: { position: "asc" },
    });
    expect(options.map((o) => [o.label, o.isCorrect])).toEqual([
      ["X", false],
      ["Y", true],
    ]);
  });

  it("freezes the answer key once a learner has answered, but allows rewording", async () => {
    const q = await quizSetup();
    const question = q.questions[0]!;
    await answerOnce(q.learner, q.course.id, q.lesson.id, { [question.id]: 0 });

    actAs(q.owner);
    const same = { ...q.base, questionId: question.id, type: "SINGLE_CHOICE" as const };
    const rekeyed = await upsertQuizQuestion({
      ...same,
      prompt: "Q0",
      options: ["A", "B", "C"],
      correctIndexes: [1],
    });
    expect(rekeyed?.serverError).toMatch(/already answered/);
    const relabelled = await upsertQuizQuestion({
      ...same,
      prompt: "Q0",
      options: ["A!", "B", "C"],
      correctIndexes: [0],
    });
    expect(relabelled?.serverError).toMatch(/already answered/);

    const reworded = await upsertQuizQuestion({
      ...same,
      prompt: "Reworded",
      options: ["A", "B", "C"],
      correctIndexes: [0],
      points: 3,
    });
    expect(reworded?.serverError).toBeUndefined();
    const after = await db.quizQuestion.findUniqueOrThrow({
      where: { id: question.id },
      include: { options: { orderBy: { position: "asc" } } },
    });
    expect(after.prompt).toBe("Reworded");
    expect(after.points).toBe(3);
    // Same option rows: recorded selections still point at them.
    expect(after.options.map((o) => o.id)).toEqual(question.options.map((o) => o.id));
    expect(after.options.map((o) => o.isCorrect)).toEqual([true, false, false]);
  });

  it("explains why an answered question can't be deleted", async () => {
    const q = await quizSetup();
    const question = q.questions[0]!;
    await answerOnce(q.learner, q.course.id, q.lesson.id, { [question.id]: 0 });

    actAs(q.owner);
    const res = await deleteQuizQuestion({ ...q.base, questionId: question.id });
    expect(res?.serverError).toMatch(/already answered this question, so it can't be deleted/);
    expect(await db.quizQuestion.count({ where: { id: question.id } })).toBe(1);
  });

  it("still deletes an unanswered question", async () => {
    const q = await quizSetup();
    actAs(q.owner);
    const res = await deleteQuizQuestion({ ...q.base, questionId: q.questions[0]!.id });
    expect(res?.serverError).toBeUndefined();
    expect(await db.quizQuestion.count({ where: { quizId: q.quiz.id } })).toBe(0);
  });
});

describe("EMBED lessons", () => {
  it("require an allowed site and clear the body when retyped", async () => {
    const { tenant, owner } = await createTenant();
    const { course, section, lesson } = await createCourse(tenant.id);
    actAs(owner);
    const base = {
      tenantSlug: tenant.slug,
      courseId: course.id,
      sectionId: section.id,
      lessonId: lesson.id,
      title: "Embed",
    };
    const bad = await upsertLesson({ ...base, type: "EMBED", body: "http://example.com" });
    expect(bad?.validationErrors).toBeTruthy();

    const unknown = await upsertLesson({ ...base, type: "EMBED", body: "https://example.com/x" });
    expect(unknown?.validationErrors).toBeTruthy();

    const ok = await upsertLesson({ ...base, type: "EMBED", body: "https://player.vimeo.com/video/1" });
    expect(ok?.serverError).toBeUndefined();
    expect((await db.lesson.findUniqueOrThrow({ where: { id: lesson.id } })).body).toBe(
      "https://player.vimeo.com/video/1",
    );

    await upsertLesson({ ...base, type: "VIDEO" });
    expect((await db.lesson.findUniqueOrThrow({ where: { id: lesson.id } })).body).toBeNull();
  });
});

describe("submitProjectForReview", () => {
  it("is compare-and-swap: a published project stays published", async () => {
    const { tenant, owner } = await createTenant();
    const rubric = await db.rubric.create({
      data: { name: "Rubric", criteria: { create: { name: "Works", weightBps: 10_000 } } },
    });
    const project = await db.project.create({
      data: {
        organizationId: tenant.id,
        title: "Project",
        slug: `project-${Math.random().toString(36).slice(2, 8)}`,
        tier: "SPRINT",
        summary: "A project",
        durationWeeksMin: 1,
        durationWeeksMax: 2,
        mentorMinutesBudget: 240,
      },
    });
    await createVersion(project, {
      rubricId: rubric.id,
      steps: [{ title: "M1", isReviewCheckpoint: true }],
    });
    await db.price.create({
      data: { itemType: "PROJECT", projectId: project.id, currency: "INR", amountMinor: 100_000n },
    });
    actAs(owner);

    const res = await submitProjectForReview({ tenantSlug: tenant.slug, projectId: project.id });
    expect(res?.serverError).toBe("This project is already live or awaiting review.");
    expect((await db.project.findUniqueOrThrow({ where: { id: project.id } })).status).toBe(
      "PUBLISHED",
    );

    await db.project.update({ where: { id: project.id }, data: { status: "DRAFT" } });
    const ok = await submitProjectForReview({ tenantSlug: tenant.slug, projectId: project.id });
    expect(ok?.serverError).toBeUndefined();
    // Off sale, it is sent again as the next version: the approved one is final.
    expect(
      await db.projectVersion.findFirstOrThrow({ where: { projectId: project.id, number: 2 } }),
    ).toMatchObject({ approvedAt: null, submittedAt: expect.any(Date) });
  });
});

describe("invitations", () => {
  it("concurrent invites to one email give one invitation and 'already-invited', never a 500", async () => {
    const { tenant, owner } = await createTenant();
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        createOrgInvitation({
          organizationId: tenant.id,
          email: "same@example.test",
          role: "ORG_INSTRUCTOR",
          inviterId: owner.id,
        }),
      ),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.reason === "already-invited")).toHaveLength(5);
    expect(await db.invitation.count({ where: { organizationId: tenant.id } })).toBe(1);
  });

  async function invite(
    type: "STUDIO" | "COMPANY",
    status: "APPROVED" | "SUSPENDED" = "APPROVED",
    role?: "ORG_ADMIN" | "ORG_STUDENT",
  ) {
    const { tenant, owner } = await createTenant({ type, status });
    const invitee = await createUser();
    const created = await createOrgInvitation({
      organizationId: tenant.id,
      email: invitee.email,
      role: role ?? (type === "STUDIO" ? "ORG_INSTRUCTOR" : "ORG_STUDENT"),
      inviterId: owner.id,
    });
    if (!created.ok) throw new Error(created.reason);
    actAs(invitee);
    return { tenant, invitee, token: created.token };
  }

  it("routes creator teams to the studio and enterprise members to /learn/org", async () => {
    const creator = await invite("STUDIO");
    const toStudio = await acceptInvitation({ token: creator.token });
    expect(toStudio?.data).toEqual({ ok: true, destination: "/studio" });

    const enterprise = await invite("COMPANY");
    const toOrg = await acceptInvitation({
      token: enterprise.token,
      notice: ORGANIZATION_NOTICE_KEY,
    });
    expect(toOrg?.data).toEqual({ ok: true, destination: "/learn/org" });

    const admin = await invite("COMPANY", "APPROVED", "ORG_ADMIN");
    const toPortal = await acceptInvitation({
      token: admin.token,
      notice: ORGANIZATION_NOTICE_KEY,
    });
    expect(toPortal?.data).toEqual({ ok: true, destination: `/org/${admin.tenant.slug}` });
  });

  it("still accepts a studio's older invitation without a task", async () => {
    const { tenant, invitee, token } = await invite("STUDIO", "APPROVED", "ORG_STUDENT");
    expect((await acceptInvitation({ token }))?.data).toEqual({ ok: true, destination: "/studio" });
    expect(
      await db.membership.count({
        where: { organizationId: tenant.id, userId: invitee.id, role: "ORG_STUDENT", status: "ACTIVE" },
      }),
    ).toBe(1);
  });

  it("refuses a suspended organization and leaves the invitation pending", async () => {
    const { tenant, invitee, token } = await invite("STUDIO", "SUSPENDED");
    const res = await acceptInvitation({ token });
    expect(res?.serverError).toBe("This organisation isn't accepting new members right now.");
    expect(
      await db.membership.count({ where: { organizationId: tenant.id, userId: invitee.id } }),
    ).toBe(0);
    expect(
      (await db.invitation.findFirstOrThrow({ where: { organizationId: tenant.id } })).status,
    ).toBe("PENDING");
  });

  it("requires a verified email", async () => {
    const { tenant, invitee, token } = await invite("STUDIO");
    await db.user.update({ where: { id: invitee.id }, data: { emailVerified: false } });
    const res = await acceptInvitation({ token });
    expect(res?.serverError).toBe("Verify your email address before accepting this invitation.");
    expect(
      await db.membership.count({ where: { organizationId: tenant.id, userId: invitee.id } }),
    ).toBe(0);
  });
});
