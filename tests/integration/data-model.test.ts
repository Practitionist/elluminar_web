import { describe, expect, it } from "vitest";

import { deleteEntity } from "@/actions/course";
import { markLessonProgress } from "@/actions/learning";
import { scheduleLiveSession } from "@/actions/live";
import { purgeAuditRequestContext, writeAudit } from "@/lib/audit";
import { chargeLine, issueInvoice } from "@/lib/commerce/invoices";
import { finalizeRefund } from "@/lib/commerce/refunds";
import {
  confirmAdulthood,
  hasConsent,
  publishNotice,
  recordConsent,
  recordingConsentedUserIds,
  withdrawConsent,
} from "@/lib/consent";
import { issueCourseCredentialIfEarned } from "@/lib/credentials/issue";
import { db } from "@/lib/db";

import { buy } from "./support/checkout";
import { databaseMessage } from "./support/database-error";
import {
  createCourse,
  createProjectRun,
  createTenant,
  createUser,
  enrol,
  TEST_FEES,
} from "./support/fixtures";
import { actAs } from "./support/session";

/** Rules the database itself keeps (the "Hand-written invariants" of 0_init), and their writers. */

const refusedWith = (pattern: RegExp) => (err: unknown) => pattern.test(databaseMessage(err));

describe("access grants", () => {
  it("carry exactly the reference their source names, and a revoked one is final", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const row = await enrol(await createUser(), course.id);
    const grant = row.grants[0]!;
    await expect(
      db.enrollmentGrant.create({ data: { enrollmentId: row.id, source: "SUBSCRIPTION" } }),
    ).rejects.toThrow(/reference_matches_source/);
    await expect(
      db.enrollmentGrant.create({ data: { enrollmentId: row.id, source: "FREE" } }),
    ).rejects.toThrow(); // one open grant per source
    await expect(
      db.enrollmentGrant.update({ where: { id: grant.id }, data: { revokedAt: new Date() } }),
    ).rejects.toThrow(/window_and_end/); // a revoke says why

    await db.enrollmentGrant.update({
      where: { id: grant.id },
      data: { revokedAt: new Date(), revokeReason: "STAFF_REVOKED" },
    });
    await expect(
      db.enrollmentGrant.update({
        where: { id: grant.id },
        data: { revokedAt: null, revokeReason: null },
      }),
    ).rejects.toSatisfy(refusedWith(/not allowed/));
    await expect(
      db.enrollmentGrant.create({ data: { enrollmentId: row.id, source: "FREE" } }),
    ).resolves.toBeTruthy();
  });
});

describe("review verdicts", () => {
  async function run() {
    const { tenant } = await createTenant();
    const learner = await createUser();
    const ctx = await createProjectRun({ organizationId: tenant.id, learnerId: learner.id });
    const verdict = (decision: "PASS" | "FAIL" | "APPROVED", extra: Record<string, unknown> = {}) =>
      db.projectReview.create({
        data: {
          projectRunId: ctx.projectRun.id,
          kind: "MENTOR_FINAL",
          reviewerId: ctx.mentor.id,
          mentorAssignmentId: ctx.assignment.id,
          status: "COMPLETED",
          decision,
          completedAt: new Date(),
          ...extra,
        },
      });
    return { ...ctx, verdict };
  }

  /** A second mentor on the run, as the reviewer of a marking. */
  async function anotherMentor(projectRunId: string) {
    const { id: userId } = await createUser();
    const profile = await db.mentorProfile.create({
      data: { userId, headline: "Mentor", status: "ACTIVE" },
    });
    const assignment = await db.mentorAssignment.create({
      data: {
        projectRunId,
        mentorProfileId: profile.id,
        role: "SECONDARY",
        ...TEST_FEES,
      },
    });
    return { reviewerId: userId, mentorAssignmentId: assignment.id };
  }

  it("match their kind and status", async () => {
    const { projectRun, verdict } = await run();
    await expect(verdict("APPROVED")).rejects.toThrow(/decision_matches_kind_and_status/);
    await expect(verdict("PASS", { mentorAssignmentId: null })).rejects.toThrow(
      /completed_by_a_mentor/,
    );
    await expect(verdict("PASS", { kind: "DEFENSE" })).rejects.toSatisfy(refusedWith(/says why/));
    await expect(verdict("PASS", { kind: "DEFENSE", summary: "Explained it well." })).rejects.toThrow(
      /defense_has_session/,
    );
    await expect(
      db.projectReview.create({
        data: { projectRunId: projectRun.id, kind: "MENTOR_FINAL", decision: "PASS" },
      }),
    ).rejects.toThrow(/decision_matches_kind_and_status/);
  });

  it("are final; an appeal supersedes once and a second mark is someone else's", async () => {
    const { rubric, projectRun, verdict } = await run();
    const criterion = await db.rubricCriterion.findFirstOrThrow({ where: { rubricId: rubric.id } });
    const original = await verdict("FAIL");
    await expect(
      db.projectReview.update({ where: { id: original.id }, data: { decision: "PASS" } }),
    ).rejects.toSatisfy(refusedWith(/completed review/));
    await expect(db.projectReview.delete({ where: { id: original.id } })).rejects.toSatisfy(
      refusedWith(/completed review/),
    );
    await expect(
      db.rubricScore.create({
        data: { projectReviewId: original.id, rubricCriterionId: criterion.id, scoreBps: 1 },
      }),
    ).rejects.toSatisfy(refusedWith(/completed review/));

    await expect(verdict("PASS")).rejects.toThrow(); // only one original
    const appeal = await verdict("PASS", { supersedesReviewId: original.id });
    await expect(verdict("PASS", { supersedesReviewId: original.id })).rejects.toThrow();
    await expect(verdict("PASS", { secondMarkOfId: appeal.id })).rejects.toThrow(
      /different reviewer/,
    );
    const other = await anotherMentor(projectRun.id);
    await expect(verdict("PASS", { secondMarkOfId: appeal.id, ...other })).resolves.toBeTruthy();
  });
});

describe("rows that must belong together", () => {
  it("lesson and video, project and rubric, submission and step, credential and learner", async () => {
    const mine = await createTenant();
    const theirs = await createTenant();
    const { course, lesson } = await createCourse(mine.tenant.id);
    const learner = await createUser();
    const other = await createUser();
    const run = await createProjectRun({ organizationId: mine.tenant.id, learnerId: learner.id });
    const elsewhere = await createProjectRun({
      organizationId: mine.tenant.id,
      learnerId: other.id,
    });
    const video = await db.videoAsset.create({ data: { organizationId: theirs.tenant.id } });
    const rubric = await db.rubric.create({
      data: { organizationId: theirs.tenant.id, name: "Theirs" },
    });
    const enrollment = await enrol(learner, course.id);

    await expect(
      db.lesson.update({ where: { id: lesson.id }, data: { videoAssetId: video.id } }),
    ).rejects.toThrow();
    await expect(
      db.projectVersion.create({
        data: {
          organizationId: mine.tenant.id,
          projectId: run.project.id,
          number: 2,
          brief: "",
          rubricId: rubric.id,
        },
      }),
    ).rejects.toThrow();
    await expect(
      db.stepSubmission.create({
        data: {
          projectRunId: run.projectRun.id,
          projectVersionId: run.version.id,
          projectStepId: elsewhere.projectStep.id,
        },
      }),
    ).rejects.toThrow();
    await expect(
      db.credential.create({
        data: {
          userId: other.id,
          kind: "COURSE",
          courseId: course.id,
          enrollmentId: enrollment.id,
          verificationCode: "X",
          holderName: "h",
          title: "t",
          issuerName: "i",
        },
      }),
    ).rejects.toThrow();
  });
});

describe("live sessions", () => {
  it("cannot be scheduled without a web link to join", async () => {
    const { tenant, owner } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const cohort = await db.cohort.create({
      data: {
        organizationId: tenant.id,
        courseId: course.id,
        name: "C",
        slug: "c",
        startsAt: new Date(),
      },
    });
    actAs(owner);
    const schedule = (joinUrl: string) =>
      scheduleLiveSession({
        tenantSlug: tenant.slug,
        cohortId: cohort.id,
        title: "Class",
        scheduledStartAt: new Date(Date.now() + 86_400_000),
        joinUrl,
      });
    expect((await schedule(""))?.serverError).toContain("meeting link");
    expect((await schedule("javascript:alert(1)"))?.validationErrors).toBeTruthy();
    expect((await schedule("https://meet.google.com.evil.test/a"))?.validationErrors).toBeTruthy();
    expect((await schedule("https://meet.google.com/abc-defg-hij"))?.serverError).toBeUndefined();
    await expect(
      db.liveSession.updateMany({ data: { scheduledEndAt: new Date(0) } }),
    ).rejects.toThrow(/ends_after_start/);
  });
});

describe("course content with learner history", () => {
  it("is archived instead of deleted, and stops counting towards completion", async () => {
    const { tenant, owner } = await createTenant();
    const { course, section, lesson } = await createCourse(tenant.id);
    const unused = await db.lesson.create({
      data: {
        organizationId: tenant.id,
        courseId: course.id,
        sectionId: section.id,
        type: "ARTICLE",
        title: "Unused",
        position: 1,
      },
    });
    const learner = await createUser();
    const enrollment = await enrol(learner, course.id);
    actAs(learner);
    await markLessonProgress({ courseId: course.id, lessonId: lesson.id, status: "COMPLETED" });

    actAs(owner);
    const remove = (kind: "LESSON" | "SECTION", id: string) =>
      deleteEntity({ tenantSlug: tenant.slug, courseId: course.id, kind, id });
    await remove("LESSON", unused.id);
    expect(await db.lesson.count({ where: { id: unused.id } })).toBe(0);
    await remove("LESSON", lesson.id);
    expect(await db.lesson.findUniqueOrThrow({ where: { id: lesson.id } })).toMatchObject({
      archivedAt: expect.any(Date),
    });
    expect(await db.lessonProgress.count({ where: { enrollmentId: enrollment.id } })).toBe(1);
    expect((await remove("LESSON", lesson.id))?.serverError).toBe("Lesson not found.");
    await remove("SECTION", section.id);
    expect(
      (await db.courseSection.findUniqueOrThrow({ where: { id: section.id } })).archivedAt,
    ).not.toBeNull();
  });
});

describe("credentials", () => {
  async function certified() {
    const { tenant } = await createTenant();
    const { course, lesson } = await createCourse(tenant.id);
    const learner = await createUser();
    const { orderId } = await buy(learner, [course.id]);
    actAs(learner);
    await markLessonProgress({ courseId: course.id, lessonId: lesson.id, status: "COMPLETED" });
    const credential = await db.credential.findFirstOrThrow({ where: { userId: learner.id } });
    const item = await db.orderItem.findFirstOrThrow({ where: { orderId } });
    const payment = await db.payment.findFirstOrThrow({ where: { orderId } });
    const refundIt = async () => {
      const refund = await db.refund.create({
        data: {
          paymentId: payment.id,
          orderItemId: item.id,
          amountMinor: item.totalMinor,
          reason: "GOODWILL",
          status: "PROCESSING",
        },
      });
      await finalizeRefund(refund.id, { providerRefundRef: `rfnd_${refund.id}` });
    };
    const current = () => db.credential.findUniqueOrThrow({ where: { id: credential.id } });
    return { tenant, course, learner, credential, refundIt, current };
  }

  it("keep the name, title and issuer they were issued with", async () => {
    const { tenant, course, learner, credential, current } = await certified();
    await db.user.update({ where: { id: learner.id }, data: { name: "Renamed" } });
    await db.product.update({ where: { id: course.id }, data: { title: "Renamed" } });
    await db.organization.update({ where: { id: tenant.id }, data: { displayName: "Renamed" } });
    expect(await current()).toMatchObject({
      holderName: learner.name,
      title: course.title,
      issuerName: tenant.displayName,
      verificationCode: credential.verificationCode,
    });
  });

  it("are revoked with the refund of the only purchase behind them, and buying again issues a new one", async () => {
    const { course, learner, credential, refundIt, current } = await certified();
    await refundIt();
    expect((await current()).revokedAt).not.toBeNull();

    await buy(learner, [course.id]);
    const live = await db.credential.findMany({ where: { userId: learner.id, revokedAt: null } });
    expect(live).toHaveLength(1);
    expect(live[0]!.verificationCode).not.toBe(credential.verificationCode);
  });

  it("stand when something else also opened the course", async () => {
    const { credential, refundIt, current } = await certified();
    await db.enrollmentGrant.create({
      data: { enrollmentId: credential.enrollmentId!, source: "FREE" },
    });
    await refundIt();
    expect((await current()).revokedAt).toBeNull();
  });

  it("revoked by a person are not replaced unless someone decides so", async () => {
    const { credential } = await certified();
    await db.credential.update({
      where: { id: credential.id },
      data: { revokedAt: new Date(), revokeReason: "Issued in error" },
    });
    expect(await issueCourseCredentialIfEarned(credential.enrollmentId!)).toBeNull();
    const replaced = await issueCourseCredentialIfEarned(credential.enrollmentId!, {
      reissue: true,
    });
    expect(replaced?.revokedAt).toBeNull();
  });
});

describe("consent", () => {
  it("the latest answer counts, and neither notices nor answers can be changed", async () => {
    const user = await createUser();
    const who = { userId: user.id, purpose: "MARKETING_EMAIL" as const };
    const notice = await publishNotice({ purpose: "MARKETING_EMAIL", body: "May we write?" });
    expect(await hasConsent(who)).toBe(false);
    const given = await recordConsent(db, {
      ...who,
      noticeVersionId: notice.id,
      decision: "GRANTED",
    });
    expect(await hasConsent(who)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(await withdrawConsent(who)).toBe(true);
    expect(await hasConsent(who)).toBe(false);
    expect(await withdrawConsent(who)).toBe(false); // nothing left to withdraw
    expect(await db.consentRecord.count()).toBe(2);

    await expect(
      db.consentRecord.update({ where: { id: given.id }, data: { decision: "DECLINED" } }),
    ).rejects.toSatisfy(refusedWith(/append-only/));
    await expect(
      db.noticeVersion.update({ where: { id: notice.id }, data: { body: "x" } }),
    ).rejects.toSatisfy(refusedWith(/append-only/));
    expect((await publishNotice({ purpose: "MARKETING_EMAIL", body: "v2" })).version).toBe(2);
  });

  it("to a recording is given per person and per session, to a recording notice", async () => {
    const { tenant } = await createTenant();
    const learner = await createUser();
    const { projectRun, mentor } = await createProjectRun({
      organizationId: tenant.id,
      learnerId: learner.id,
    });
    const session = await db.liveSession.create({
      data: {
        organizationId: tenant.id,
        purpose: "MENTOR_CHECKPOINT",
        projectRunId: projectRun.id,
        title: "Call",
        scheduledStartAt: new Date(),
        scheduledEndAt: new Date(Date.now() + 3_600_000),
        joinUrl: "https://meet.example.test/x",
        hostId: mentor.id,
      },
    });
    const recording = await publishNotice({ purpose: "SESSION_RECORDING", body: "We record." });
    const terms = await publishNotice({ purpose: "TERMS_OF_USE", body: "Terms." });
    const answer = (userId: string, decision: "GRANTED" | "DECLINED", noticeVersionId: string) =>
      recordConsent(db, {
        userId,
        purpose: "SESSION_RECORDING",
        liveSessionId: session.id,
        decision,
        noticeVersionId,
      });
    await answer(learner.id, "GRANTED", recording.id);
    await answer(mentor.id, "DECLINED", recording.id);
    await expect(answer(learner.id, "GRANTED", terms.id)).rejects.toThrow("unknown notice");
    expect(await recordingConsentedUserIds(session.id)).toEqual([learner.id]);
  });

  it("adulthood is confirmed once", async () => {
    const user = await createUser();
    const first = new Date(Date.now() - 1000);
    expect(await confirmAdulthood(user.id, first)).toBe(true);
    expect(await confirmAdulthood(user.id)).toBe(false);
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).adultConfirmedAt).toEqual(
      first,
    );
  });
});

describe("audit log", () => {
  it("takes any text as the entity id, and the request behind it can be purged", async () => {
    const user = await createUser();
    await db.$transaction((tx) =>
      writeAudit(tx, {
        actorId: user.id,
        actorKind: "ADMIN",
        action: "test.touch",
        entityType: "FeatureFlag",
        entityId: "career-tier",
      }),
    );
    const row = await db.auditLog.findFirstOrThrow();
    const old = new Date(Date.now() - 91 * 86_400_000);
    await db.auditRequestContext.create({
      data: { auditLogId: row.id, ip: "203.0.113.7", createdAt: old },
    });
    expect(await purgeAuditRequestContext()).toBe(1);
    expect(await db.auditLog.count()).toBe(1);
  });

  it("append-only tables refuse TRUNCATE", async () => {
    for (const table of ["audit_logs", "ledger_entries", "invoices", "consent_records", "external_refunds"]) {
      await expect(db.$executeRawUnsafe(`TRUNCATE "${table}" CASCADE`), table).rejects.toSatisfy(
        refusedWith(/TRUNCATE on/),
      );
    }
  });
});

describe("invoices", () => {
  it("are final once issued", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    await buy(await createUser(), [course.id]);
    const invoice = await db.invoice.findFirstOrThrow();
    await expect(
      db.invoice.update({ where: { id: invoice.id }, data: { buyerName: "Someone else" } }),
    ).rejects.toSatisfy(refusedWith(/final/));
    await expect(db.invoice.delete({ where: { id: invoice.id } })).rejects.toThrow();
    await expect(db.invoiceLine.updateMany({ data: { quantity: 2 } })).rejects.toSatisfy(
      refusedWith(/append-only/),
    );
  });

  it("can precede the payment, which is then attached instead of invoiced again", async () => {
    const { tenant } = await createTenant({ type: "COMPANY" });
    const license = await db.license.create({
      data: {
        organizationId: tenant.id,
        kind: "CATALOG",
        seats: 1,
        startsAt: new Date(),
        endsAt: new Date(Date.now() + 86_400_000),
      },
    });
    const input = {
      target: { licenseId: license.id },
      currency: "INR",
      buyer: { name: "Acme", address: null, gstin: null, stateCode: "29" },
      lines: [chargeLine("Licence", 118_000n, 1800)],
    };
    const issued = await db.$transaction((tx) => issueInvoice(tx, input));
    expect(issued.issued).toBe(true);
    const payment = await db.payment.create({
      data: {
        licenseId: license.id,
        provider: "MANUAL",
        providerPaymentRef: "UTR-1",
        amountMinor: 118_000n,
        status: "CAPTURED",
        capturedAt: new Date(),
      },
    });
    const paid = await db.$transaction((tx) =>
      issueInvoice(tx, { ...input, paymentId: payment.id }),
    );
    expect(paid).toMatchObject({ issued: false, attachedTo: expect.any(String) });
    expect(await db.invoice.findMany()).toMatchObject([{ paymentId: payment.id }]);
  });
});
