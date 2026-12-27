import { describe, expect, it } from "vitest";

import { deleteEntity } from "@/actions/course";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { isForeignKeyViolation, isUniqueViolationOn } from "@/lib/prisma-error";

import { databaseMessage } from "./support/database-error";
import {
  boughtProject,
  createCourse,
  createLedgerAccount,
  createPlan,
  createProjectRun,
  createTenant,
  createUser,
  enrol,
  TEST_FEES,
} from "./support/fixtures";
import { actAs } from "./support/session";

/**
 * Hand-written rules of `0_init`, each with what it refuses and what it must let through. The flows that write these rows
 * (refunds, appeals, seats, invitations, checkout) have their own tests, which run under the same rules.
 */

const DAY = 86_400_000;
const inDays = (days: number) => new Date(Date.now() + days * DAY);
const now = () => new Date();

const refused = (rule: string) => (err: unknown) => databaseMessage(err).includes(rule);
const otherOrganization = (err: unknown) => isForeignKeyViolation(err);

describe("a status and its date agree", () => {
  it("lesson progress is completed exactly when it has a completion date", async () => {
    const { tenant } = await createTenant();
    const { course, lesson } = await createCourse(tenant.id);
    const { id: enrollmentId } = await enrol(await createUser(), course.id);
    const { id } = await db.lessonProgress.create({
      data: { enrollmentId, lessonId: lesson.id, status: "IN_PROGRESS" },
    });
    const set = (data: Prisma.LessonProgressUncheckedUpdateInput) =>
      db.lessonProgress.update({ where: { id }, data });
    await expect(set({ status: "COMPLETED" })).rejects.toSatisfy(refused("completed_has_date"));
    await expect(set({ completedAt: now() })).rejects.toSatisfy(refused("completed_has_date"));
    await set({ status: "COMPLETED", completedAt: now() });
  });

  it("a project run has a date and a result exactly while it is passed or failed", async () => {
    const { projectRun } = await boughtProject({ run: { status: "IN_PROGRESS" } });
    const set = (data: Prisma.ProjectRunUncheckedUpdateInput) =>
      db.projectRun.update({ where: { id: projectRun.id }, data });
    const rule = refused("result_matches_status");
    await expect(set({ status: "PASSED" })).rejects.toSatisfy(rule);
    await expect(set({ status: "FAILED", completedAt: now() })).rejects.toSatisfy(rule);
    await expect(set({ finalScoreBps: 5000 })).rejects.toSatisfy(rule);
    await set({ status: "FAILED", completedAt: now(), finalScoreBps: 4000 });
    // Opened again: both go, or the page would still show the old result.
    await expect(set({ status: "IN_PROGRESS" })).rejects.toSatisfy(rule);
    await set({ status: "IN_PROGRESS", completedAt: null, finalScoreBps: null });
    await set({ status: "REFUNDED" });
  });

  it("a taken seat has its student and date, and only a revoked one a revocation date", async () => {
    const { tenant } = await createTenant({ type: "COLLEGE" });
    const license = await db.license.create({
      data: { organizationId: tenant.id, kind: "CATALOG", seats: 1, startsAt: inDays(-1), endsAt: inDays(30) },
    });
    const { id } = await db.licenseSeat.create({
      data: { organizationId: tenant.id, licenseId: license.id, inviteEmail: "asha@example.test" },
    });
    const set = (data: Prisma.LicenseSeatUncheckedUpdateInput) =>
      db.licenseSeat.update({ where: { id }, data });
    const rule = refused("license_seats_status_matches_dates");
    const { id: userId } = await createUser();
    await expect(set({ status: "ACTIVATED", activatedAt: now() })).rejects.toSatisfy(rule);
    await expect(set({ status: "ACTIVATED", userId })).rejects.toSatisfy(rule);
    await expect(set({ status: "REVOKED" })).rejects.toSatisfy(rule);
    await expect(set({ revokedAt: now() })).rejects.toSatisfy(rule);
    await set({ status: "ACTIVATED", userId, activatedAt: now() });
    await set({ status: "REVOKED", revokedAt: now() });
    // The row is used again for the next invitation.
    await set({ status: "INVITED", activatedAt: null, revokedAt: null });
  });

  it("an order and its payment have their dates exactly once the money arrived", async () => {
    const buyer = await createUser();
    const order = await db.order.create({
      data: { userId: buyer.id, billingName: buyer.name, billingEmail: buyer.email, status: "PENDING_PAYMENT" },
    });
    const payment = await db.payment.create({
      data: { orderId: order.id, provider: "RAZORPAY", mode: "TEST", amountMinor: 100n },
    });
    const setOrder = (data: Prisma.OrderUncheckedUpdateInput) =>
      db.order.update({ where: { id: order.id }, data });
    const setPayment = (data: Prisma.PaymentUncheckedUpdateInput) =>
      db.payment.update({ where: { id: payment.id }, data });
    await expect(setOrder({ status: "PAID" })).rejects.toSatisfy(refused("orders_paid_has_date"));
    await expect(setOrder({ paidAt: now() })).rejects.toSatisfy(refused("orders_paid_has_date"));
    await expect(setPayment({ status: "CAPTURED" })).rejects.toSatisfy(refused("payments_captured_has_date"));
    await expect(setPayment({ capturedAt: now() })).rejects.toSatisfy(refused("payments_captured_has_date"));
    // Paid after it expired, then given back.
    await setOrder({ status: "EXPIRED" });
    await setPayment({ status: "CAPTURED", capturedAt: now() });
    await setOrder({ status: "PAID", paidAt: now() });
    await setOrder({ status: "PARTIALLY_REFUNDED" });
    await setOrder({ status: "REFUNDED" });
  });

  it("a paid payout has the date it was paid", async () => {
    const { tenant } = await createTenant();
    const account = await createLedgerAccount("EARNINGS_PAYABLE", { organizationId: tenant.id });
    const revenue = await createLedgerAccount("PLATFORM_REVENUE");
    await db.ledgerTransaction.create({
      data: {
        kind: "ADJUSTMENT",
        idempotencyKey: "test:earned",
        entries: {
          create: [
            { accountId: revenue.id, direction: "DEBIT", amountMinor: 1n },
            { accountId: account.id, direction: "CREDIT", amountMinor: 1n },
          ],
        },
      },
    });
    const earned = await db.ledgerEntry.findFirstOrThrow({ where: { accountId: account.id } });
    const pay = (providerRef: string, processedAt?: Date) =>
      db.payout.create({
        data: {
          accountId: account.id,
          amountMinor: 1n,
          status: "PAID",
          providerRef,
          processedAt,
          items: { create: { ledgerEntryId: earned.id, amountMinor: 1n } },
        },
      });
    await expect(pay("UTR-1")).rejects.toSatisfy(refused("payouts_paid_has_date"));
    await pay("UTR-2", now());
  });

  it("a processed refund has its date, and keeps it when the bank refuses it later", async () => {
    const { item } = await boughtProject();
    const payment = await db.payment.findFirstOrThrow({ where: { orderId: item.orderId } });
    const { id } = await db.refund.create({
      data: { paymentId: payment.id, orderItemId: item.id, amountMinor: item.totalMinor, reason: "OTHER" },
    });
    const set = (data: Prisma.RefundUncheckedUpdateInput) => db.refund.update({ where: { id }, data });
    await expect(set({ status: "PROCESSED" })).rejects.toSatisfy(refused("refunds_processed_has_date"));
    await expect(set({ processedAt: now() })).rejects.toSatisfy(refused("refunds_processed_has_date"));
    await set({ status: "PROCESSED", processedAt: now() });
    await set({ status: "FAILED" });
  });

  it("an accepted invitation says who accepted it and when, a declined one when", async () => {
    const { tenant, owner } = await createTenant();
    const { id } = await db.invitation.create({
      data: {
        organizationId: tenant.id,
        inviterId: owner.id,
        email: "asha@example.test",
        tokenHash: "hash",
        expiresAt: inDays(1),
      },
    });
    const set = (data: Prisma.InvitationUncheckedUpdateInput) => db.invitation.update({ where: { id }, data });
    const rule = refused("answer_matches_status");
    await expect(set({ status: "DECLINED" })).rejects.toSatisfy(rule);
    await expect(set({ status: "ACCEPTED", respondedAt: now() })).rejects.toSatisfy(rule);
    await expect(set({ acceptedById: owner.id })).rejects.toSatisfy(rule);
    await set({ status: "DECLINED", respondedAt: now() });
    await set({ status: "PENDING", respondedAt: null });
    await set({ status: "ACCEPTED", acceptedById: owner.id, respondedAt: now() });
  });
});

describe("who reviews a project", () => {
  async function run() {
    const { tenant } = await createTenant();
    const learner = await createUser();
    const ctx = await createProjectRun({ organizationId: tenant.id, learnerId: learner.id });
    const assign = async (userId: string) => {
      const profile = await db.mentorProfile.create({
        data: { userId, headline: "Mentor", status: "ACTIVE" },
      });
      return db.mentorAssignment.create({
        data: { projectRunId: ctx.projectRun.id, mentorProfileId: profile.id, role: "SECONDARY", ...TEST_FEES },
      });
    };
    const mark = (reviewerId: string, mentorAssignmentId: string, supersedesReviewId?: string) =>
      db.projectReview.create({
        data: {
          projectRunId: ctx.projectRun.id,
          kind: "MENTOR_FINAL",
          reviewerId,
          mentorAssignmentId,
          supersedesReviewId,
          status: "COMPLETED",
          decision: "FAIL",
          completedAt: now(),
        },
      });
    return { ...ctx, learner, assign, mark };
  }

  it("is never the student", async () => {
    const { learner, assign, assignment } = await run();
    await expect(assign(learner.id)).rejects.toSatisfy(refused("cannot review their own project"));
    const { id } = await db.mentorProfile.findUniqueOrThrow({ where: { userId: learner.id } });
    await expect(
      db.mentorAssignment.update({ where: { id: assignment.id }, data: { mentorProfileId: id } }),
    ).rejects.toSatisfy(refused("cannot review their own project"));
    await assign((await createUser()).id);
    // The student can be the mentor of someone else's run.
    const other = await run();
    await db.mentorAssignment.create({
      data: { projectRunId: other.projectRun.id, mentorProfileId: id, role: "SECONDARY", ...TEST_FEES },
    });
  });

  it("says which hand-in it looked at, when there was one", async () => {
    const { mentor, assignment, mark } = await run();
    // Nothing was handed in, so a FAIL has nothing to name.
    await mark(mentor.id, assignment.id);

    const other = await run();
    const work = await db.stepSubmission.create({
      data: {
        projectRunId: other.projectRun.id,
        projectVersionId: other.version.id,
        projectStepId: other.projectStep.id,
      },
    });
    await expect(other.mark(other.mentor.id, other.assignment.id)).rejects.toSatisfy(
      refused("names the hand-ins it looked at"),
    );
    const complete = async (kind: "MENTOR_CHECKPOINT" | "MENTOR_FINAL", named: boolean) => {
      const { id } = await db.projectReview.create({
        data: {
          projectRunId: other.projectRun.id,
          kind,
          stepSubmissionId: kind === "MENTOR_CHECKPOINT" ? work.id : null,
          reviewerId: other.mentor.id,
          mentorAssignmentId: other.assignment.id,
          reviewedWork: named ? { create: { stepSubmissionId: work.id } } : undefined,
        },
      });
      return db.projectReview.update({
        where: { id },
        data: {
          status: "COMPLETED",
          decision: kind === "MENTOR_FINAL" ? "FAIL" : "APPROVED",
          completedAt: now(),
        },
      });
    };
    await expect(complete("MENTOR_CHECKPOINT", false)).rejects.toSatisfy(refused("names the hand-in"));
    await complete("MENTOR_CHECKPOINT", true);
    await complete("MENTOR_FINAL", true);
  });

  it("is the mentor who was assigned", async () => {
    const { mentor, assignment, mark } = await run();
    await expect(mark((await createUser()).id, assignment.id)).rejects.toSatisfy(
      refused("not the mentor of this assignment"),
    );
    await mark(mentor.id, assignment.id);
  });

  it("is someone else after an accepted appeal, and can be the same mentor without one", async () => {
    const { mentor, assignment, assign, mark } = await run();
    const first = await mark(mentor.id, assignment.id);
    const again = await mark(mentor.id, assignment.id, first.id);
    await db.verdictAppeal.create({ data: { projectReviewId: again.id, reason: "Not counted" } });
    await db.verdictAppeal.update({
      where: { projectReviewId: again.id },
      data: { status: "ACCEPTED", decidedAt: now(), decidedById: (await createUser()).id },
    });
    await expect(mark(mentor.id, assignment.id, again.id)).rejects.toSatisfy(
      refused("replaced by a different reviewer"),
    );
    const second = await createUser();
    const appealed = await mark(second.id, (await assign(second.id)).id, again.id);
    // Another review that staff allow later is free again.
    await mark(mentor.id, assignment.id, appealed.id);
  });
});

describe("links stay inside one organization", () => {
  const twoStudios = async () => [(await createTenant()).tenant.id, (await createTenant()).tenant.id] as const;

  it("a certificate template is the platform's or your own, and never changes owner", async () => {
    const [mine, theirs] = await twoStudios();
    const template = (organizationId: string | null) =>
      db.certificateTemplate.create({ data: { organizationId, name: "T" } });
    const [own, platform, foreign] = [await template(mine), await template(null), await template(theirs)];
    const { course } = await createCourse(mine);
    const { project } = await createProjectRun({ organizationId: mine, learnerId: (await createUser()).id });
    const program = await db.program.create({ data: { organizationId: mine, title: "P", slug: "p" } });
    const users = [
      (certificateTemplateId: string) => db.course.update({ where: { id: course.id }, data: { certificateTemplateId } }),
      (certificateTemplateId: string) => db.project.update({ where: { id: project.id }, data: { certificateTemplateId } }),
      (certificateTemplateId: string) => db.program.update({ where: { id: program.id }, data: { certificateTemplateId } }),
    ];
    for (const use of users) {
      await expect(use(foreign.id)).rejects.toSatisfy(refused("belongs to another organization"));
      await use(platform.id);
      await use(own.id);
    }
    await expect(
      db.certificateTemplate.update({ where: { id: own.id }, data: { organizationId: theirs } }),
    ).rejects.toSatisfy(refused("not allowed"));
    await db.certificateTemplate.update({ where: { id: own.id }, data: { coBrandPartnerName: "Acme" } });
  });

  it("a lesson's file and the picture of a course or project are your own", async () => {
    const [mine, theirs] = await twoStudios();
    const file = (organizationId: string) =>
      db.mediaAsset.create({
        data: { organizationId, bucket: "uploads", path: "x", filename: "x.pdf", mime: "application/pdf" },
      });
    const [own, foreign] = [await file(mine), await file(theirs)];
    const { course, lesson } = await createCourse(mine);
    const { project } = await createProjectRun({ organizationId: mine, learnerId: (await createUser()).id });
    const uses = [
      (mediaAssetId: string) =>
        db.lessonResource.create({
          data: { organizationId: mine, lessonId: lesson.id, mediaAssetId },
        }),
      (thumbnailAssetId: string) =>
        db.product.update({ where: { id: course.id }, data: { thumbnailAssetId, thumbnailAlt: "A queue" } }),
      (thumbnailAssetId: string) =>
        db.product.update({ where: { id: project.id }, data: { thumbnailAssetId, thumbnailAlt: "A queue" } }),
    ];
    for (const use of uses) {
      await expect(use(foreign.id)).rejects.toSatisfy(otherOrganization);
      await use(own.id);
    }
    // A picture and the words that describe it come and go together.
    for (const half of [{ thumbnailAlt: null }, { thumbnailAlt: "  " }, { thumbnailAssetId: null }]) {
      await expect(db.product.update({ where: { id: course.id }, data: half })).rejects.toSatisfy(
        refused("products_picture_has_alt"),
      );
    }
  });

  it("the recording of a class is your own, and its lesson is archived instead of deleted", async () => {
    const mine = await createTenant();
    const theirs = await createTenant();
    const { course, lesson } = await createCourse(mine.tenant.id);
    const foreign = await createCourse(theirs.tenant.id);
    const cohort = await db.cohort.create({
      data: { organizationId: mine.tenant.id, courseId: course.id, name: "C", slug: "c", startsAt: now() },
    });
    const { id } = await db.liveSession.create({
      data: {
        organizationId: mine.tenant.id,
        purpose: "COHORT_CLASS",
        courseId: course.id,
        cohortId: cohort.id,
        title: "Class",
        scheduledStartAt: now(),
        scheduledEndAt: inDays(1),
        joinUrl: "https://meet.example.test/x",
        hostId: mine.owner.id,
      },
    });
    // Students were told that it is recorded, and somebody checked who is in the recording.
    const unannounced = await db.videoAsset.create({ data: { organizationId: mine.tenant.id } });
    await expect(
      db.liveSession.update({ where: { id }, data: { recordingVideoAssetId: unannounced.id } }),
    ).rejects.toThrow();
    await db.liveSession.update({
      where: { id },
      data: { isRecorded: true, recordingCheckedAt: now(), recordingCheckedById: mine.owner.id },
    });
    const video = (organizationId: string) => db.videoAsset.create({ data: { organizationId } });
    const set = (data: Prisma.LiveSessionUncheckedUpdateInput) => db.liveSession.update({ where: { id }, data });
    await expect(set({ recordingLessonId: foreign.lesson.id })).rejects.toSatisfy(otherOrganization);
    await expect(
      set({ recordingVideoAssetId: (await video(theirs.tenant.id)).id }),
    ).rejects.toSatisfy(otherOrganization);
    await set({
      recordingLessonId: lesson.id,
      recordingVideoAssetId: (await video(mine.tenant.id)).id,
    });

    actAs(mine.owner);
    const removed = await deleteEntity({
      tenantSlug: mine.tenant.slug,
      courseId: course.id,
      kind: "LESSON",
      id: lesson.id,
    });
    expect(removed?.serverError).toBeUndefined();
    expect((await db.lesson.findUniqueOrThrow({ where: { id: lesson.id } })).archivedAt).not.toBeNull();
  });

  it("a report is about a group of its own organization", async () => {
    const [mine, theirs] = await twoStudios();
    const group = async (organizationId: string) => {
      const program = await db.program.create({ data: { organizationId, title: "P", slug: "p" } });
      return db.programGroup.create({ data: { organizationId, programId: program.id, name: "G" } });
    };
    const report = (programGroupId: string) =>
      db.reportExport.create({ data: { organizationId: mine, kind: "COMPLETION", programGroupId } });
    const foreign = await group(theirs);
    await expect(report(foreign.id)).rejects.toSatisfy(otherOrganization);
    await report((await group(mine)).id);
  });
});

describe("an accepted answer", () => {
  it("is a post of that thread, and goes with it", async () => {
    const { tenant, owner } = await createTenant();
    const { course } = await createCourse(tenant.id);
    const ask = async () => {
      const thread = await db.discussionThread.create({
        data: {
          organizationId: tenant.id,
          scopeType: "COURSE",
          courseId: course.id,
          authorId: owner.id,
          title: "Q",
          body: "",
        },
      });
      const post = await db.discussionPost.create({
        data: { threadId: thread.id, authorId: owner.id, body: "" },
      });
      return { thread, post };
    };
    const [one, two] = [await ask(), await ask()];
    const accept = (acceptedPostId: string) =>
      db.discussionThread.update({ where: { id: one.thread.id }, data: { acceptedPostId } });
    await expect(accept(two.post.id)).rejects.toSatisfy(isForeignKeyViolation);
    await accept(one.post.id);
    await db.discussionThread.delete({ where: { id: one.thread.id } });
    expect(await db.discussionPost.count({ where: { threadId: one.thread.id } })).toBe(0);
  });
});

describe("one-to-one links", () => {
  it("an order line starts one run, and runs that nobody bought do not get in each other's way", async () => {
    const { item, project, version, learner, tenant, projectRun } = await boughtProject();
    const start = (data: Pick<Prisma.ProjectRunUncheckedCreateInput, "source" | "orderItemId">) =>
      db.projectRun.create({
        data: {
          sellerOrganizationId: tenant.id,
          projectId: project.id,
          projectVersionId: version.id,
          userId: learner.id,
          ...data,
        },
      });
    const twice = await start({ source: "PURCHASE", orderItemId: item.id }).catch((e: unknown) => e);
    expect(isUniqueViolationOn(twice, "orderItemId")).toBe(true);
    await start({ source: "ADMIN_GRANT" });
    await start({ source: "ADMIN_GRANT" });
    const line = await db.orderItem.findUniqueOrThrow({
      where: { id: item.id },
      include: { projectRun: true },
    });
    expect(line.projectRun?.id).toBe(projectRun.id);
  });

  it("what an order line opens belongs to the buyer, and that never moves to someone else", async () => {
    const { item, project, version, learner, tenant } = await boughtProject();
    const stranger = await createUser();
    const foreign = refused("bought by someone else");
    const { course } = await createCourse(tenant.id);
    const line = { source: "PURCHASE", orderItemId: item.id } as const;
    await expect(
      db.projectRun.create({
        data: {
          ...line,
          sellerOrganizationId: tenant.id,
          projectId: project.id,
          projectVersionId: version.id,
          userId: stranger.id,
        },
      }),
    ).rejects.toSatisfy(foreign);
    await expect(enrol(stranger, course.id, { grant: line })).rejects.toSatisfy(foreign);
    const { id: enrollmentId } = await enrol(learner, course.id, { grant: line });

    const fixed = refused("not allowed");
    await expect(
      db.projectRun.updateMany({ where: { orderItemId: item.id }, data: { userId: stranger.id } }),
    ).rejects.toSatisfy(foreign);
    await expect(
      db.order.update({ where: { id: item.orderId }, data: { userId: stranger.id } }),
    ).rejects.toSatisfy(fixed);
    await expect(
      db.enrollment.update({ where: { id: enrollmentId }, data: { userId: stranger.id } }),
    ).rejects.toSatisfy(fixed);
  });

  it("a refund has one credit note, and invoices have none", async () => {
    const { item } = await boughtProject();
    const payment = await db.payment.findFirstOrThrow({ where: { orderId: item.orderId } });
    const refund = await db.refund.create({
      data: { paymentId: payment.id, orderItemId: item.id, amountMinor: item.totalMinor, reason: "OTHER" },
    });
    const issue = (number: string, note?: { correctsInvoiceId: string; refundId: string }) =>
      db.invoice.create({
        data: {
          kind: note ? "CREDIT_NOTE" : "INVOICE",
          orderId: item.orderId,
          number,
          sellerLegalName: "S",
          sellerAddress: "A",
          sellerCin: "C",
          sellerEmail: "s@example.test",
          sellerPhone: "1",
          sellerWebsite: "w",
          buyerName: "B",
          taxableMinor: 1n,
          totalMinor: 1n,
          ...note,
        },
      });
    const invoice = await issue("T-1");
    const answer = { correctsInvoiceId: invoice.id, refundId: refund.id };
    const note = await issue("T-2", answer);
    const twice = await issue("T-3", answer).catch((e: unknown) => e);
    expect(isUniqueViolationOn(twice, "refundId")).toBe(true);
    const { creditNote } = await db.refund.findUniqueOrThrow({
      where: { id: refund.id },
      include: { creditNote: true },
    });
    expect(creditNote?.id).toBe(note.id);
  });
});

describe("one way to write a fact", () => {
  it("currency codes are upper case on every table that has one", async () => {
    const user = await createUser();
    const { tenant } = await createTenant({ type: "COLLEGE" });
    const plan = await createPlan("p", "P");
    const coupon = (code: string, currency: string | null) =>
      db.coupon.create({
        data: {
          code,
          name: "C",
          currency,
          ...(currency
            ? { discountType: "FIXED_AMOUNT" as const, amountMinor: 1n }
            : { discountType: "PERCENT" as const, percentBps: 100 }),
        },
      });
    const cart = (currency: string) => db.cart.create({ data: { userId: user.id, currency } });
    const license = (currency: string) =>
      db.license.create({
        data: { organizationId: tenant.id, kind: "CATALOG", seats: 1, startsAt: now(), endsAt: inDays(1), currency },
      });
    const planRef = (currency: string) =>
      db.planProviderRef.create({
        data: { planId: plan.id, provider: "RAZORPAY", mode: "TEST", interval: "MONTHLY", currency, providerPlanRef: "r" },
      });
    await expect(coupon("A", "inr")).rejects.toSatisfy(refused("coupons_currency_format"));
    await expect(cart("inr")).rejects.toSatisfy(refused("carts_currency_format"));
    await expect(license("inr")).rejects.toSatisfy(refused("licenses_currency_format"));
    await expect(planRef("inr")).rejects.toSatisfy(refused("plan_provider_refs_currency_format"));
    await coupon("B", "INR");
    await coupon("C", null);
    await cart("INR");
    await license("INR");
    await planRef("INR");
    const [invoices] = await db.$queryRaw<Array<{ rules: bigint }>>`
      SELECT count(*) AS rules FROM pg_constraint WHERE conname = 'invoices_currency_format' AND convalidated`;
    expect(invoices!.rules).toBe(1n);
  });

  it("the platform's legal details are in the settings, not on its organization", async () => {
    const { tenant } = await createTenant();
    const college = await createTenant({ type: "COLLEGE" });
    const set = (id: string, data: Prisma.OrganizationUpdateInput) =>
      db.organization.update({ where: { id }, data });
    await set(tenant.id, { isPlatform: true });
    await expect(set(tenant.id, { legalName: "Us" })).rejects.toSatisfy(refused("platform_details_in_settings"));
    await expect(set(tenant.id, { stateCode: "27" })).rejects.toSatisfy(refused("platform_details_in_settings"));
    await set(tenant.id, { supportEmail: "help@example.test" });
    await set(college.tenant.id, { legalName: "College Trust", stateCode: "27" });
  });
});
