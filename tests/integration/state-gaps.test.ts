import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { submitCourseForReview, upsertAssignment, upsertQuiz } from "@/actions/course";
import { acceptAnswer } from "@/actions/discussions";
import { markLessonProgress, startQuizAttempt, submitQuizAttempt } from "@/actions/learning";
import { recordLicensePayment } from "@/actions/license";
import { bulkEnrollSeats } from "@/actions/program";
import { reviewStepSubmission } from "@/actions/project-work";
import { db } from "@/lib/db";

import { createCourse, createTenant, createUser, createVersion, enrol, TEST_FEES } from "./support/fixtures";
import { actAs } from "./support/session";

/**
 * The smaller authorisation and state gaps closed after pull request old#93.
 * Each test fails on the code before the fix.
 */

/** A course whose only lesson is a one-question quiz (answer: option 0). */
async function quizCourse(lessonData: Record<string, unknown> = {}) {
  const { tenant, owner } = await createTenant();
  const { course, lesson } = await createCourse(tenant.id);
  await db.lesson.update({ where: { id: lesson.id }, data: { type: "QUIZ", ...lessonData } });
  const quiz = await db.quiz.create({
    data: { organizationId: tenant.id, lessonId: lesson.id, title: "Check", passBps: 5000 },
  });
  const question = await db.quizQuestion.create({
    data: {
      organizationId: tenant.id,
      quizId: quiz.id,
      type: "SINGLE_CHOICE",
      prompt: "Pick A",
      options: {
        create: [
          { position: 0, label: "A", isCorrect: true },
          { position: 1, label: "B" },
        ],
      },
      points: 1,
      position: 0,
    },
  });
  return { tenant, owner, course, lesson, quiz, question };
}

describe("learner actions follow the same enrolment rule as the pages", () => {
  it("a completed enrolment keeps working; one whose only grant has expired does not", async () => {
    const { tenant } = await createTenant();
    const { course, lesson } = await createCourse(tenant.id);
    const finished = await createUser();
    const lapsed = await createUser();
    await enrol(finished, course.id, { completedAt: new Date() });
    await enrol(lapsed, course.id, {
      grant: {
        startsAt: new Date(Date.now() - 86_400_000),
        expiresAt: new Date(Date.now() - 60_000),
      },
    });

    actAs(finished);
    const ok = await markLessonProgress({
      courseId: course.id,
      lessonId: lesson.id,
      status: "IN_PROGRESS",
    });
    expect(ok?.serverError).toBeUndefined();

    actAs(lapsed);
    const refused = await markLessonProgress({
      courseId: course.id,
      lessonId: lesson.id,
      status: "IN_PROGRESS",
    });
    expect(refused?.serverError).toBe("You're not enrolled in this course.");
  });

  it("a drip-locked lesson cannot be marked complete or have its quiz started", async () => {
    const { tenant } = await createTenant();
    const { course, lesson } = await createCourse(tenant.id);
    await db.lesson.update({ where: { id: lesson.id }, data: { releaseAfterDays: 7 } });
    const learner = await createUser();
    const enrollment = await enrol(learner, course.id);

    actAs(learner);
    const result = await markLessonProgress({
      courseId: course.id,
      lessonId: lesson.id,
      status: "COMPLETED",
    });
    expect(result?.serverError).toBe("This lesson isn't available yet.");
    expect(await db.lessonProgress.count({ where: { enrollmentId: enrollment.id } })).toBe(0);

    const q = await quizCourse({ releaseAt: new Date(Date.now() + 86_400_000) });
    await enrol(learner, q.course.id);
    const started = await startQuizAttempt({ courseId: q.course.id, lessonId: q.lesson.id });
    expect(started?.serverError).toBe("This quiz isn't available yet.");
    expect(await db.quizAttempt.count()).toBe(0);
  });

  it("a quiz passed after the enrolment was refunded writes no progress", async () => {
    const q = await quizCourse();
    const learner = await createUser();
    const enrollment = await enrol(learner, q.course.id);

    actAs(learner);
    const started = await startQuizAttempt({ courseId: q.course.id, lessonId: q.lesson.id });
    const attemptId = started!.data!.attemptId;
    await db.enrollmentGrant.updateMany({
      where: { enrollmentId: enrollment.id },
      data: { revokedAt: new Date(), revokeReason: "REFUNDED" },
    });

    const submitted = await submitQuizAttempt({ attemptId, answers: { [q.question.id]: 0 } });
    expect(submitted?.serverError).toBe("You're not enrolled in this course.");
    expect(await db.lessonProgress.count({ where: { enrollmentId: enrollment.id } })).toBe(0);
    expect(
      (await db.quizAttempt.findUniqueOrThrow({ where: { id: attemptId } })).submittedAt,
    ).toBeNull();
  });

  it("an attempt is graded once even if submitted twice at the same moment", async () => {
    const q = await quizCourse();
    const learner = await createUser();
    await enrol(learner, q.course.id);
    actAs(learner);
    const attemptId = (await startQuizAttempt({ courseId: q.course.id, lessonId: q.lesson.id }))!
      .data!.attemptId;

    const results = await Promise.all([
      submitQuizAttempt({ attemptId, answers: { [q.question.id]: 0 } }),
      submitQuizAttempt({ attemptId, answers: { [q.question.id]: 1 } }),
    ]);
    expect(results.filter((r) => r?.serverError === "Already submitted.")).toHaveLength(1);
  });
});

describe("step reviews", () => {
  async function reviewSetup(runStatus: "IN_REVIEW" | "PASSED") {
    const { tenant } = await createTenant();
    const rubric = await db.rubric.create({ data: { name: "Rubric" } });
    const criterion = await db.rubricCriterion.create({
      data: { rubricId: rubric.id, name: "Correctness", weightBps: 4000 },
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
    const version = await createVersion(project, {
      rubricId: rubric.id,
      steps: [{ title: "M1", isReviewCheckpoint: false }],
    });
    const projectStep = version.steps[0]!;
    const learner = await createUser();
    const mentor = await createUser();
    const outsider = await createUser();
    const profile = await db.mentorProfile.create({
      data: { userId: mentor.id, headline: "Mentor", status: "ACTIVE" },
    });
    const projectRun = await db.projectRun.create({
      data: {
        sellerOrganizationId: tenant.id,
        projectId: project.id,
        userId: learner.id,
        source: "ADMIN_GRANT",
        status: runStatus,
        ...(runStatus === "PASSED" ? { completedAt: new Date(), finalScoreBps: 8000 } : {}),
        projectVersionId: version.id,
        mentorKickoffAt: new Date(Date.now() - 86_400_000),
      },
    });
    await db.mentorAssignment.create({
      data: { projectRunId: projectRun.id, mentorProfileId: profile.id, ...TEST_FEES },
    });
    const submission = await db.stepSubmission.create({
      data: {
        projectRunId: projectRun.id,
        projectVersionId: version.id,
        projectStepId: projectStep.id,
        status: "IN_REVIEW",
      },
    });
    const review = await db.projectReview.create({
      data: {
        projectRunId: projectRun.id,
        stepSubmissionId: submission.id,
        kind: "MENTOR_CHECKPOINT",
        status: "PENDING",
      },
    });
    return { mentor, outsider, criterion, projectRun, review };
  }

  const review = (projectReviewId: string, rubricScores: Array<Record<string, unknown>> = []) =>
    reviewStepSubmission({
      projectReviewId,
      decision: "CHANGES_REQUESTED",
      summary: "Please rework the second part.",
      rubricScores: rubricScores as never,
    });

  it("a checkpoint completed after the final verdict cannot move a passed project back", async () => {
    const ctx = await reviewSetup("PASSED");
    actAs(ctx.mentor);
    const result = await review(ctx.review.id);
    expect(result?.serverError).toBe("This project is already finalised.");
    expect(
      (await db.projectRun.findUniqueOrThrow({ where: { id: ctx.projectRun.id } })).status,
    ).toBe("PASSED");
    // The review itself rolled back with it.
    expect(
      (await db.projectReview.findUniqueOrThrow({ where: { id: ctx.review.id } })).status,
    ).toBe("PENDING");
  });

  it("a score above the criterion's weight is refused; the stored maximum is the criterion's", async () => {
    const ctx = await reviewSetup("IN_REVIEW");
    actAs(ctx.mentor);
    const over = await review(ctx.review.id, [
      { rubricCriterionId: ctx.criterion.id, score: 500, maxScore: 1000 },
    ]);
    expect(over?.serverError).toBe("A rubric score is above that criterion's maximum.");
    expect(await db.rubricScore.count()).toBe(0);

    const ok = await review(ctx.review.id, [
      { rubricCriterionId: ctx.criterion.id, score: 30, maxScore: 1000 },
    ]);
    expect(ok?.serverError).toBeUndefined();
    const score = await db.rubricScore.findFirstOrThrow({
      where: { projectReviewId: ctx.review.id },
    });
    // 30 out of the criterion's 40.
    expect(score.scoreBps).toBe(7500);
  });

  it("someone who is not the mentor gets the same answer as a review that does not exist", async () => {
    const ctx = await reviewSetup("IN_REVIEW");
    actAs(ctx.outsider);
    const notMine = await review(ctx.review.id);
    const missing = await review(randomUUID());
    expect(notMine?.serverError).toBe("Review not found or already completed.");
    expect(missing?.serverError).toBe(notMine?.serverError);
  });
});

describe("licences and seats", () => {
  async function enterprise() {
    const { tenant, owner } = await createTenant({ type: "COMPANY" });
    const admin = await createUser({ role: "admin" });
    return { tenant, owner, admin };
  }

  const licence = (tenantId: string, data: Record<string, unknown> = {}) =>
    db.license.create({
      data: {
        organizationId: tenantId,
        kind: "CATALOG",
        scopeAll: true,
        seats: 5,
        startsAt: new Date(Date.now() - 86_400_000),
        endsAt: new Date(Date.now() + 30 * 86_400_000),
        status: "ACTIVE",
        activatedAt: new Date(),
        ...data,
      },
    });

  it("a cancelled or expired licence takes money only when staff say that it arrived, and stays over", async () => {
    const { tenant, admin } = await enterprise();
    for (const status of ["CANCELLED", "EXPIRED"] as const) {
      const l = await licence(tenant.id, { status });
      actAs(admin);
      await db.organization.update({ where: { id: tenant.id }, data: { stateCode: "27" } });
      const payment = { licenseId: l.id, amountRupees: 1000, reference: `UTR-${status}` };
      expect((await recordLicensePayment(payment))?.serverError).toContain("nothing is owed on it");
      expect(await db.payment.count({ where: { licenseId: l.id } })).toBe(0);
      const arrived = await recordLicensePayment({ ...payment, acceptExcess: true });
      expect(arrived?.data?.activated).toBe(false);
      expect(await db.invoice.count({ where: { licenseId: l.id } })).toBe(1);
      expect((await db.license.findUniqueOrThrow({ where: { id: l.id } })).status).toBe(status);
    }
  });

  it("a draft licence is activated by paying the value staff confirmed", async () => {
    const { tenant, admin } = await enterprise();
    const l = await licence(tenant.id, { status: "DRAFT", confirmedValueMinor: 100_000n });
    await db.organization.update({ where: { id: tenant.id }, data: { stateCode: "27" } });
    actAs(admin);
    const result = await recordLicensePayment({
      licenseId: l.id,
      amountRupees: 1000,
      reference: "UTR-1",
    });
    expect(result?.serverError).toBeUndefined();
    expect((await db.license.findUniqueOrThrow({ where: { id: l.id } })).status).toBe("ACTIVE");
    // The contract money is posted once, as cash in against GST and platform revenue.
    const payment = await db.payment.findFirstOrThrow({ where: { licenseId: l.id } });
    const posted = await db.ledgerTransaction.findMany({
      where: { paymentId: payment.id },
      include: { entries: true },
    });
    expect(posted).toHaveLength(1);
    const sum = (d: "DEBIT" | "CREDIT") =>
      posted[0]!.entries.filter((e) => e.direction === d).reduce((t, e) => t + e.amountMinor, 0n);
    expect(sum("DEBIT")).toBe(100_000n);
    expect(sum("CREDIT")).toBe(100_000n);
  });

  it("only seats on an active licence for the cohort's programme can be enrolled", async () => {
    const { tenant, owner } = await enterprise();
    const program = await db.program.create({
      data: { organizationId: tenant.id, title: "Programme", slug: "programme" },
    });
    const cohort = await db.programGroup.create({
      data: { organizationId: tenant.id, programId: program.id, name: "Cohort 1", status: "OPEN" },
    });
    const learner = await createUser();
    const catalogue = await licence(tenant.id);
    const catalogueSeat = await db.licenseSeat.create({
      data: {
        organizationId: tenant.id,
        licenseId: catalogue.id,
        userId: learner.id,
        status: "ACTIVATED",
        activatedAt: new Date(),
      },
    });

    actAs(owner);
    const refused = await bulkEnrollSeats({
      tenantSlug: tenant.slug,
      programGroupId: cohort.id,
      seatIds: [catalogueSeat.id],
    });
    expect(refused?.serverError).toBe("No activated seats selected.");
    expect(await db.programEnrollment.count()).toBe(0);

    const programmeLicence = await licence(tenant.id, { kind: "PROGRAM", programId: program.id, scopeAll: false });
    const programmeSeat = await db.licenseSeat.create({
      data: {
        organizationId: tenant.id,
        licenseId: programmeLicence.id,
        userId: learner.id,
        status: "ACTIVATED",
        activatedAt: new Date(),
      },
    });
    const enrolled = await bulkEnrollSeats({
      tenantSlug: tenant.slug,
      programGroupId: cohort.id,
      seatIds: [programmeSeat.id],
    });
    expect(enrolled?.data?.enrolled).toBe(1);
  });
});

describe("discussions", () => {
  async function thread(status: "OPEN" | "LOCKED" | "REMOVED") {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const author = await createUser();
    const replier = await createUser();
    const t = await db.discussionThread.create({
      data: {
        organizationId: tenant.id,
        scopeType: "COURSE",
        courseId: course.id,
        authorId: author.id,
        title: "Q",
        body: "",
        status,
      },
    });
    const visible = await db.discussionPost.create({
      data: { threadId: t.id, authorId: replier.id, body: "" },
    });
    const removed = await db.discussionPost.create({
      data: { threadId: t.id, authorId: replier.id, body: "", status: "REMOVED" },
    });
    return { author, t, visible, removed };
  }

  it("a removed post cannot be accepted as the answer", async () => {
    const { author, t, removed } = await thread("OPEN");
    actAs(author);
    const result = await acceptAnswer({ threadId: t.id, postId: removed.id });
    expect(result?.serverError).toBe("Answer not found.");
    expect(
      (await db.discussionThread.findUniqueOrThrow({ where: { id: t.id } })).acceptedPostId,
    ).toBeNull();
  });

  it("a locked or removed thread cannot have an answer accepted", async () => {
    for (const status of ["LOCKED", "REMOVED"] as const) {
      const { author, t, visible } = await thread(status);
      actAs(author);
      const result = await acceptAnswer({ threadId: t.id, postId: visible.id });
      expect(result?.serverError).toBe("Only the author can accept an answer.");
      expect((await db.discussionThread.findUniqueOrThrow({ where: { id: t.id } })).status).toBe(
        status,
      );
    }
  });
});

describe("course authoring state", () => {
  it("submitting a live course for review does not pull it out of the catalogue", async () => {
    const { tenant, owner } = await createTenant();
    const { course } = await createCourse(tenant.id, { status: "PUBLISHED" });
    actAs(owner);
    const result = await submitCourseForReview({ tenantSlug: tenant.slug, courseId: course.id });
    expect(result?.serverError).toBe("This course is already live or awaiting review.");
    expect((await db.course.findUniqueOrThrow({ where: { id: course.id } })).status).toBe(
      "PUBLISHED",
    );
  });

  it("a quiz or assignment attaches only to a lesson of that type", async () => {
    const { tenant, owner } = await createTenant();
    const { course, lesson } = await createCourse(tenant.id); // an ARTICLE lesson
    const base = { tenantSlug: tenant.slug, courseId: course.id, lessonId: lesson.id };
    actAs(owner);

    const quiz = await upsertQuiz({ ...base, title: "Quiz" });
    expect(quiz?.serverError).toBe("Lesson not found.");
    const assignment = await upsertAssignment({
      ...base,
      title: "Assignment",
      instructions: "Do it",
      gradingType: "MANUAL",
      maxPoints: 10,
      submissionKinds: ["TEXT"],
      allowResubmission: false,
    } as Parameters<typeof upsertAssignment>[0]);
    expect(assignment?.serverError).toBe("Lesson not found.");
    expect(await db.quiz.count({ where: { lessonId: lesson.id } })).toBe(0);
    expect(await db.courseAssignment.count({ where: { lessonId: lesson.id } })).toBe(0);

    await db.lesson.update({ where: { id: lesson.id }, data: { type: "QUIZ" } });
    expect((await upsertQuiz({ ...base, title: "Quiz" }))?.serverError).toBeUndefined();
  });
});
