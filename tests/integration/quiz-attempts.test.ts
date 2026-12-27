import { describe, expect, it } from "vitest";

import { reviewCourse, submitCourseForReview } from "@/actions/course";
import {
  markLessonProgress,
  saveQuizAnswers,
  startQuizAttempt,
  submitQuizAttempt,
} from "@/actions/learning";
import { db } from "@/lib/db";
import { finalizeExpiredQuizAttempts } from "@/lib/learning/quiz-attempts";

import { createCourse, createTenant, createUser, enrol } from "./support/fixtures";
import { actAs } from "./support/session";

/** A timed one-question quiz course (answer: option 0) with an enrolled learner, signed in. */
async function timedQuiz() {
  const { tenant, owner } = await createTenant();
  const { course, section, lesson } = await createCourse(tenant.id);
  await db.lesson.update({ where: { id: lesson.id }, data: { type: "QUIZ" } });
  const quiz = await db.quiz.create({
    data: {
      organizationId: tenant.id,
      lessonId: lesson.id,
      title: "Check",
      passBps: 5000,
      timeLimitSec: 600,
    },
  });
  const question = await db.quizQuestion.create({
    data: {
      organizationId: tenant.id,
      quizId: quiz.id,
      type: "SINGLE_CHOICE",
      prompt: "Pick A",
      position: 0,
      options: {
        create: [
          { position: 0, label: "A", isCorrect: true },
          { position: 1, label: "B" },
        ],
      },
    },
  });
  const learner = await createUser();
  const enrollment = await enrol(learner, course.id);
  actAs(learner);
  const ids = { courseId: course.id, lessonId: lesson.id };
  return { tenant, owner, course, section, lesson, quiz, question, learner, enrollment, ids };
}

type Quiz = Awaited<ReturnType<typeof timedQuiz>>;

const start = async (q: Quiz) => (await startQuizAttempt(q.ids))!.data!.attemptId;
const attemptRow = (id: string) => db.quizAttempt.findUniqueOrThrow({ where: { id } });
const expire = (id: string) =>
  db.quizAttempt.update({ where: { id }, data: { dueAt: new Date(Date.now() - 60_000) } });
const enrollmentRow = (q: Quiz) =>
  db.enrollment.findUniqueOrThrow({ where: { id: q.enrollment.id } });

describe("a timed attempt", () => {
  it("is graded on the saved answers once, even if nobody submits it", async () => {
    const q = await timedQuiz();
    const id = await start(q);
    await saveQuizAnswers({ attemptId: id, answers: { [q.question.id]: 0 } });
    await expire(id);

    const runs = await Promise.all([finalizeExpiredQuizAttempts(), finalizeExpiredQuizAttempts()]);
    expect(runs[0].quizAttemptsClosed + runs[1].quizAttemptsClosed).toBe(1);
    expect(await attemptRow(id)).toMatchObject({ scorePoints: 1, passed: true });
    expect(await db.quizAnswer.count({ where: { attemptId: id } })).toBe(1);
    expect(await enrollmentRow(q)).toMatchObject({ progressBps: 10000 });
  });

  it("takes no answer after the time is up", async () => {
    const q = await timedQuiz();
    const id = await start(q);
    await saveQuizAnswers({ attemptId: id, answers: { [q.question.id]: 1 } });
    await expire(id);

    const late = { attemptId: id, answers: { [q.question.id]: 0 } };
    expect((await saveQuizAnswers(late))?.data).toEqual({ closed: true });
    expect((await submitQuizAttempt(late))?.data).toMatchObject({ score: 0, passed: false });
  });

  it("is not resumed once it has run out: starting again grades it and opens the next", async () => {
    const q = await timedQuiz();
    const id = await start(q);
    await expire(id);
    const next = await start(q);
    expect(next).not.toBe(id);
    expect((await attemptRow(id)).submittedAt).not.toBeNull();
  });

  it("two tabs starting at once open one attempt", async () => {
    const q = await timedQuiz();
    const ids = await Promise.all(Array.from({ length: 4 }, () => start(q)));
    expect(new Set(ids).size).toBe(1);
    expect(await db.quizAttempt.count()).toBe(1);
  });

  it("a submit racing the sweep, and saves racing each other, count once", async () => {
    const q = await timedQuiz();
    const id = await start(q);
    const saves = await Promise.all(
      [0, 0, 0].map((a) => saveQuizAnswers({ attemptId: id, answers: { [q.question.id]: a } })),
    );
    expect(saves.every((s) => s?.data?.closed === false)).toBe(true);
    await expire(id);
    await Promise.all([
      submitQuizAttempt({ attemptId: id, answers: {} }),
      finalizeExpiredQuizAttempts(),
    ]);
    expect(await db.quizAnswer.count({ where: { attemptId: id } })).toBe(1);
    expect((await attemptRow(id)).scorePoints).toBe(1);
  });

  it("another learner cannot save to it", async () => {
    const q = await timedQuiz();
    const id = await start(q);
    actAs(await createUser());
    const res = await saveQuizAnswers({ attemptId: id, answers: { [q.question.id]: 0 } });
    expect(res?.serverError).toBe("Attempt not found.");
    expect(await db.quizAnswer.count()).toBe(0);
  });
});

describe("progress never goes down", () => {
  async function finishedArticle() {
    const { tenant } = await createTenant();
    const { course, section, lesson } = await createCourse(tenant.id);
    const learner = await createUser();
    const enrollment = await enrol(learner, course.id);
    actAs(learner);
    const mark = (lessonId: string, status: "IN_PROGRESS" | "COMPLETED") =>
      markLessonProgress({ courseId: course.id, lessonId, status, lastPositionSec: 15 });
    await mark(lesson.id, "COMPLETED");
    const done = () => db.enrollment.findUniqueOrThrow({ where: { id: enrollment.id } });
    return { tenant, course, section, lesson, enrollment, mark, done };
  }

  it("rewatching keeps the lesson completed, with its first completion time", async () => {
    const f = await finishedArticle();
    const row = () => db.lessonProgress.findFirstOrThrow({ where: { lessonId: f.lesson.id } });
    const first = (await row()).completedAt;
    await f.mark(f.lesson.id, "IN_PROGRESS");
    await f.mark(f.lesson.id, "COMPLETED");
    expect(await row()).toMatchObject({
      status: "COMPLETED",
      completedAt: first,
      lastPositionSec: 15,
    });
  });

  it("a lesson added afterwards lowers nothing and keeps the certificate", async () => {
    const f = await finishedArticle();
    const before = await f.done();
    const added = await db.lesson.create({
      data: {
        organizationId: f.tenant.id,
        courseId: f.course.id,
        sectionId: f.section.id,
        type: "ARTICLE",
        title: "Added later",
        position: 1,
      },
    });
    await f.mark(added.id, "IN_PROGRESS");
    expect(await f.done()).toMatchObject({ progressBps: 10000, completedAt: before.completedAt });
    expect(await db.credential.count({ where: { revokedAt: null } })).toBe(1);
  });
});

describe("an empty quiz", () => {
  it("cannot be submitted for review or published", async () => {
    const q = await timedQuiz();
    await db.quizQuestion.delete({ where: { id: q.question.id } });
    await db.product.update({ where: { id: q.course.id }, data: { status: "DRAFT" } });
    actAs(q.owner);
    const submitted = await submitCourseForReview({
      tenantSlug: q.tenant.slug,
      courseId: q.course.id,
    });
    expect(submitted?.serverError).toMatch(/at least one question/);

    actAs(await createUser({ role: "admin" }));
    const { updatedAt } = await db.product.update({
      where: { id: q.course.id },
      data: { status: "IN_REVIEW" },
    });
    const published = await reviewCourse({
      courseId: q.course.id,
      decision: "PUBLISHED",
      seen: { updatedAt, changedAt: null },
    });
    expect(published?.serverError).toMatch(/at least one question/);
  });
});
