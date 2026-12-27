// Demo volume for populated dashboards: a second creator studio, mentors, learners with progress,
// discussions, assessment activity and a handful of orders that carry their full money trail
// (payment, invoice, balanced ledger transactions, one refund, one payout).
//
// Idempotent: rows are found by slug, email, provider reference or ledger idempotency key before they
// are created. Money is BigInt paise; rates are basis points.

import type { PrismaClient } from "../../src/generated/prisma/client";
import {
  formatInvoiceNumber,
  indianFinancialYear,
  type InvoiceSeriesCode,
} from "../../src/lib/commerce/invoice-number";
import { REFUND_RULE_VERSION } from "../../src/lib/commerce/refund-rule";
import type { SeedCommercials } from "./commercial";
import {
  daysAgo,
  daysFromNow,
  ensureEnrollment,
  ensureLedgerAccount,
  ensureMember,
  ensureOrg,
  ensurePrice,
  ensureProduct,
  ensureUser,
  INR,
  paise,
  postLedger,
  SEED_EMAIL_DOMAIN,
  splitSale,
} from "./helpers";
import { seedDefenseStates } from "./defense-states";
import { seedScreenStates } from "./screen-states";

/** Demo sales are those of a supplier not registered for GST: no tax anywhere. */
const GST_BPS = 0;
/** An invented supplier for demo invoices. The real details are set in PlatformSettings, never in git. */
const DEMO_SUPPLIER = {
  sellerLegalName: "Demo Supplier (not a real company)",
  sellerAddress: "1 Example Street, Example City 000000",
  sellerCin: "U00000XX0000XXX000000",
  sellerEmail: "billing@example.test",
  sellerPhone: "+91 00000 00000",
  sellerWebsite: "example.test",
};
const seedEmail = (local: string) => `${local}@${SEED_EMAIL_DOMAIN}`;

async function nextInvoiceNumber(db: PrismaClient, series: InvoiceSeriesCode) {
  const financialYear = indianFinancialYear(new Date());
  const row = await db.invoiceSeries.upsert({
    where: { series_financialYear: { series, financialYear } },
    create: { series, financialYear, nextNumber: 2 },
    update: { nextNumber: { increment: 1 } },
  });
  return formatInvoiceNumber(series, financialYear, row.nextNumber - 1);
}

export async function seedComplexMockData(db: PrismaClient, commercials: SeedCommercials) {
  console.log("→ Demo volume…");

  // ── People ──────────────────────────────────────────────────────────
  const admin = await ensureUser(db, seedEmail("admin"), "Seed Admin", "ADMIN");
  const learners: Array<Awaited<ReturnType<typeof ensureUser>>> = [];
  for (const [i, name] of ["Ananya", "Vikram", "Ishaan", "Meera", "Rohit", "Tara"].entries()) {
    learners.push(await ensureUser(db, seedEmail(`learner${i + 1}`), `${name} (demo learner)`));
  }
  const owner = await ensureUser(db, seedEmail("northwind-owner"), "Northwind Owner");
  const instructor = await ensureUser(
    db,
    seedEmail("northwind-instructor"),
    "Northwind Instructor",
  );
  const mentorUser = await ensureUser(db, seedEmail("mentor1"), "Demo Mentor");

  const org = await ensureOrg(db, {
    slug: "northwind-studio",
    displayName: "Northwind Studio",
    type: "STUDIO",
    status: "APPROVED",
    about: "Data and backend courses taught by working engineers.",
  });
  await ensureMember(db, org.id, owner.id, "ORG_OWNER");
  await ensureMember(db, org.id, instructor.id, "ORG_INSTRUCTOR");

  const mentor = await db.mentorProfile.upsert({
    where: { userId: mentorUser.id },
    // Room for every run of `seedScreenStates` and `seedDefenseStates`.
    update: { maxActiveRuns: 12 },
    create: {
      maxActiveRuns: 12,
      userId: mentorUser.id,
      headline: "Staff engineer, distributed systems",
      bio: "Fifteen years building payment and data platforms.",
      expertiseTags: ["typescript", "postgres", "system-design"],
      level: "SENIOR",
      status: "ACTIVE",
      vettedById: admin.id,
      vettedAt: new Date(),
    },
  });

  // A second mentor, who can mark an appealed project again.
  const secondMentorUser = await ensureUser(db, seedEmail("mentor2"), "Second Demo Mentor");
  await db.mentorProfile.upsert({
    where: { userId: secondMentorUser.id },
    update: {},
    create: {
      userId: secondMentorUser.id,
      headline: "Backend engineer",
      expertiseTags: ["typescript", "redis"],
      level: "SENIOR",
      status: "ACTIVE",
      vettedById: admin.id,
      vettedAt: new Date(),
    },
  });

  // ── Catalog ─────────────────────────────────────────────────────────
  const category = await db.category.findUniqueOrThrow({ where: { slug: "data-science-ai" } });
  const courseSpecs = [
    {
      slug: "sql-for-analysts",
      title: "SQL for Analysts",
      priceRupees: 100,
      level: "BEGINNER" as const,
    },
    {
      slug: "postgres-internals",
      title: "Postgres Internals",
      priceRupees: 1000,
      level: "ADVANCED" as const,
    },
    {
      slug: "data-pipelines",
      title: "Reliable Data Pipelines",
      priceRupees: 500,
      level: "INTERMEDIATE" as const,
    },
  ];
  const courses: Array<Awaited<ReturnType<typeof ensureProduct>>> = [];
  for (const spec of courseSpecs) {
    const course = await ensureProduct(db, {
      type: "COURSE",
      organizationId: org.id,
      createdById: owner.id,
      title: spec.title,
      slug: spec.slug,
      summary: `${spec.title}, taught through real cases`,
      categoryId: category.id,
      status: "PUBLISHED",
      publishedAt: daysAgo(40),
      course: {
        create: { description: `A practical course: ${spec.title}.`, level: spec.level },
      },
    });
    if ((await db.courseSection.count({ where: { courseId: course.id } })) === 0) {
      const base = { organizationId: org.id, courseId: course.id };
      const section = await db.courseSection.create({
        data: { ...base, title: "Core ideas", position: 0 },
      });
      await db.lesson.createMany({
        data: [
          {
            ...base,
            sectionId: section.id,
            type: "ARTICLE",
            title: "Orientation",
            position: 0,
            isFreePreview: true,
            body: "What you will build and how to work through it.",
          },
          {
            ...base,
            sectionId: section.id,
            type: "VIDEO",
            title: "The core model",
            position: 1,
            durationSec: 840,
          },
        ],
      });
    }
    await ensurePrice(db, { id: course.id, type: "COURSE" }, paise(spec.priceRupees));
    courses.push(course);
  }

  // ── Free enrollments with varied progress ───────────────────────────
  for (const [i, learner] of learners.entries()) {
    const course = courses[i % courses.length];
    if (
      await db.enrollment.findFirst({
        where: { userId: learner.id, courseId: course.id, cohortId: null },
      })
    )
      continue;
    const progressBps = [0, 2500, 4000, 6000, 8000, 10000][i];
    await ensureEnrollment(db, {
      organizationId: org.id,
      userId: learner.id,
      courseId: course.id,
      progress: {
        progressBps,
        completedAt: progressBps === 10000 ? daysAgo(3) : null,
        lastActivityAt: daysAgo(i),
      },
      grant: { source: "FREE" },
    });
  }

  // ── Live session on the demo cohort ─────────────────────────────────
  const demo = await db.organization.findUniqueOrThrow({ where: { slug: "demo-academy" } });
  const demoOwner = await db.membership.findFirstOrThrow({
    where: { organizationId: demo.id, role: "ORG_OWNER" },
  });
  const demoCohort = await db.cohort.findFirstOrThrow({
    where: { organizationId: demo.id, slug: "upcoming" },
  });
  if (!(await db.liveSession.findFirst({ where: { cohortId: demoCohort.id } }))) {
    await db.liveSession.create({
      data: {
        organizationId: demo.id,
        purpose: "COHORT_CLASS",
        courseId: demoCohort.courseId,
        cohortId: demoCohort.id,
        title: "Kick-off and Q&A",
        scheduledStartAt: daysFromNow(14),
        scheduledEndAt: new Date(daysFromNow(14).getTime() + 3_600_000),
        joinUrl: "https://meet.google.com/abc-defg-hij",
        hostId: demoOwner.userId,
      },
    });
  }

  // ── Discussion with an accepted answer ──────────────────────────────
  const course = courses[0];
  if (!(await db.discussionThread.findFirst({ where: { courseId: course.id } }))) {
    const thread = await db.discussionThread.create({
      data: {
        organizationId: org.id,
        scopeType: "COURSE",
        courseId: course.id,
        authorId: learners[0].id,
        title: "When should I prefer a LEFT JOIN over a subquery?",
        body: "Both give me the same rows on my sample data. Is there a rule of thumb?",
        kind: "QUESTION",
      },
    });
    const answer = await db.discussionPost.create({
      data: {
        threadId: thread.id,
        authorId: instructor.id,
        body: "Prefer the join when you need columns from both sides; use EXISTS for pure filtering.",
      },
    });
    await db.discussionPost.create({
      data: {
        threadId: thread.id,
        authorId: learners[1].id,
        body: "That cleared it up, thanks.",
      },
    });
    await db.discussionThread.update({
      where: { id: thread.id },
      data: {
        acceptedPostId: answer.id,
        status: "RESOLVED",
        replyCount: 2,
        lastActivityAt: new Date(),
      },
    });
  }

  // ── Assessment activity on the demo course ──────────────────────────
  const demoEnrollmentCourse = await db.product.findFirstOrThrow({
    where: { type: "COURSE", organizationId: demo.id, slug: "fullstack-nextjs" },
  });
  const learner = learners[1];
  const demoEnrollment = await ensureEnrollment(db, {
    organizationId: demo.id,
    userId: learner.id,
    courseId: demoEnrollmentCourse.id,
    progress: { progressBps: 5000 },
    grant: { source: "ADMIN_GRANT", grantedById: admin.id },
  });

  const quiz = await db.quiz.findFirst({
    where: { organizationId: demo.id, lesson: { courseId: demoEnrollmentCourse.id } },
    include: { questions: { include: { options: true }, orderBy: { position: "asc" } } },
  });
  if (
    quiz &&
    !(await db.quizAttempt.findFirst({ where: { quizId: quiz.id, userId: learner.id } }))
  ) {
    const maxPoints = quiz.questions.reduce((s, q) => s + q.points, 0);
    const attempt = await db.quizAttempt.create({
      data: {
        quizId: quiz.id,
        userId: learner.id,
        enrollmentId: demoEnrollment.id,
        attemptNo: 1,
        seed: 7,
        submittedAt: daysAgo(2),
        gradedAt: daysAgo(2),
        scorePoints: maxPoints,
        maxPoints,
        passed: true,
      },
    });
    for (const q of quiz.questions) {
      const correct = q.options.filter((o) => o.isCorrect);
      await db.quizAnswer.create({
        data: {
          attemptId: attempt.id,
          questionId: q.id,
          isCorrect: true,
          pointsAwarded: q.points,
          selections: { create: correct.map((o) => ({ optionId: o.id })) },
        },
      });
    }
  }

  const assignment = await db.courseAssignment.findFirst({
    where: { organizationId: demo.id, lesson: { courseId: demoEnrollmentCourse.id } },
  });
  if (
    assignment &&
    !(await db.assignmentSubmission.findFirst({
      where: { assignmentId: assignment.id, userId: learner.id },
    }))
  ) {
    await db.assignmentSubmission.create({
      data: {
        assignmentId: assignment.id,
        userId: learner.id,
        enrollmentId: demoEnrollment.id,
        text: "Schema attached in the repo.",
        repoUrl: "https://github.com/example/booking-schema",
        status: "GRADED",
        submittedAt: daysAgo(4),
        scorePoints: 86,
        feedback: "Clean model. Add an index on the booking window.",
        gradedById: owner.id,
        gradedAt: daysAgo(3),
      },
    });
  }

  // ── Orders: payment, invoice and ledger together ────────────────────
  const sprint = await db.product.findFirstOrThrow({
    where: { type: "PROJECT", organizationId: demo.id, slug: "rate-limited-api" },
    include: { publishedVersion: true, project: { select: { tier: true } } },
  });
  const sprintVersion = sprint.publishedVersion!;
  const sprintPrice = await db.price.findFirstOrThrow({
    where: { productId: sprint.id, currency: INR, region: null, mentorLevel: null },
  });

  type Target =
    | { kind: "COURSE"; id: string; title: string; orgId: string; priceId: string; gross: bigint }
    | { kind: "PROJECT"; id: string; title: string; orgId: string; priceId: string; gross: bigint };
  const courseTarget = async (c: (typeof courses)[number]): Promise<Target> => {
    const price = await db.price.findFirstOrThrow({
      where: { productId: c.id, cohortId: null, currency: INR, region: null },
    });
    return {
      kind: "COURSE",
      id: c.id,
      title: c.title,
      orgId: org.id,
      priceId: price.id,
      gross: price.amountMinor,
    };
  };
  const projectTarget: Target = {
    kind: "PROJECT",
    id: sprint.id,
    title: sprint.title,
    orgId: demo.id,
    priceId: sprintPrice.id,
    gross: sprintPrice.amountMinor,
  };

  const platformClearing = await ensureLedgerAccount(db, "GATEWAY_CLEARING");
  const platformRevenue = await ensureLedgerAccount(db, "PLATFORM_REVENUE");
  const platformTax = await ensureLedgerAccount(db, "TAX_PAYABLE");

  const placeOrder = async (
    ref: string,
    buyer: (typeof learners)[number],
    target: Target,
    status: "PAID" | "PENDING_PAYMENT" | "REFUNDED",
    /** Given for a sale that is old enough to be paid out. */
    soldDaysAgo?: number,
  ) => {
    if (
      await db.payment.findFirst({
        where: { provider: "RAZORPAY", providerOrderRef: `seed_order_${ref}` },
      })
    )
      return;
    const { base, tax, platformFee, sellerEarnings } = splitSale(
      target.gross,
      GST_BPS,
      commercials.commissionBps,
    );
    const paidAt = status === "PENDING_PAYMENT" ? null : daysAgo(soldDaysAgo ?? 10);

    const order = await db.order.create({
      data: {
        userId: buyer.id,
        status,
        subtotalMinor: target.gross, // prices include tax
        taxMinor: tax,
        totalMinor: target.gross,
        billingName: buyer.name,
        billingEmail: buyer.email,
        placeOfSupplyStateCode: "29",
        placedAt: daysAgo(soldDaysAgo ?? 10),
        paidAt,
        expiresAt: status === "PENDING_PAYMENT" ? daysFromNow(1) : null,
      },
    });
    const item = await db.orderItem.create({
      data: {
        orderId: order.id,
        productType: target.kind,
        productId: target.id,
        projectVersionId: target.kind === "PROJECT" ? sprintVersion.id : null,
        sellerOrganizationId: target.orgId,
        title: target.title,
        priceId: target.priceId,
        unitAmountMinor: target.gross,
        taxMinor: tax,
        taxRateBps: GST_BPS,
        totalMinor: target.gross,
        commissionBps: commercials.commissionBps,
        platformFeeMinor: platformFee,
        sellerEarningsMinor: sellerEarnings,
        refundRuleVersion: REFUND_RULE_VERSION,
        fulfillmentStatus: status === "PENDING_PAYMENT" ? "PENDING" : "FULFILLED",
      },
    });
    const payment = await db.payment.create({
      data: {
        orderId: order.id,
        provider: "RAZORPAY",
        mode: "TEST",
        providerOrderRef: `seed_order_${ref}`,
        providerPaymentRef: status === "PENDING_PAYMENT" ? null : `seed_pay_${ref}`,
        method: "UPI",
        amountMinor: target.gross,
        status: status === "PENDING_PAYMENT" ? "CREATED" : "CAPTURED",
        capturedAt: paidAt,
      },
    });
    if (status === "PENDING_PAYMENT") return;

    // Fulfilment: access, invoice, sale transaction.
    if (target.kind === "COURSE") {
      await ensureEnrollment(db, {
        organizationId: target.orgId,
        userId: buyer.id,
        courseId: target.id,
        grant: { source: "PURCHASE", orderItemId: item.id },
      });
    } else {
      await db.projectRun.create({
        data: {
          sellerOrganizationId: target.orgId,
          projectId: target.id,
          userId: buyer.id,
          source: "PURCHASE",
          orderItemId: item.id,
          projectVersionId: sprintVersion.id,
          status: "PASSED",
          mentorKickoffAt: daysAgo(8),
          startedAt: daysAgo(9),
          completedAt: daysAgo(1),
          finalScoreBps: 8600,
        },
      });
    }
    const invoice = await db.invoice.create({
      data: {
        kind: "INVOICE",
        orderId: order.id,
        paymentId: payment.id,
        ...DEMO_SUPPLIER,
        number: await nextInvoiceNumber(db, "INV"),
        series: "INV",
        buyerName: buyer.name,
        taxableMinor: base,
        totalMinor: target.gross,
        lines: {
          create: [
            {
              position: 0,
              orderItemId: item.id,
              description: target.title,
              taxableMinor: base,
              taxRateBps: GST_BPS,
              taxMinor: tax,
              totalMinor: target.gross,
            },
          ],
        },
      },
    });
    const seller = await ensureLedgerAccount(db, "EARNINGS_PAYABLE", {
      organizationId: target.orgId,
    });
    await postLedger(
      db,
      {
        kind: "SALE",
        idempotencyKey: `sale:${item.id}`,
        paymentId: payment.id,
        orderItemId: item.id,
        postedAt: soldDaysAgo ? daysAgo(soldDaysAgo) : undefined,
      },
      [
        { accountId: platformClearing.id, direction: "DEBIT", amountMinor: target.gross },
        { accountId: platformTax.id, direction: "CREDIT", amountMinor: tax },
        { accountId: seller.id, direction: "CREDIT", amountMinor: sellerEarnings },
        { accountId: platformRevenue.id, direction: "CREDIT", amountMinor: platformFee },
      ],
    );

    if (status === "REFUNDED") {
      const refund = await db.refund.create({
        data: {
          paymentId: payment.id,
          orderItemId: item.id,
          kind: "ITEM",
          amountMinor: target.gross,
          reason: "WITHIN_WINDOW",
          status: "PROCESSED",
          requestedById: buyer.id,
          decidedById: admin.id,
          decidedAt: daysAgo(6),
          providerRefundRef: `seed_rfnd_${ref}`,
          processedAt: daysAgo(6),
        },
      });
      await db.invoice.create({
        data: {
          kind: "CREDIT_NOTE",
          orderId: order.id,
          paymentId: payment.id,
          ...DEMO_SUPPLIER,
          refundId: refund.id,
          correctsInvoiceId: invoice.id,
          number: await nextInvoiceNumber(db, "CN"),
          series: "CN",
          buyerName: buyer.name,
          taxableMinor: base,
          totalMinor: target.gross,
          lines: {
            create: [
              {
                position: 0,
                orderItemId: item.id,
                description: target.title,
                taxableMinor: base,
                taxRateBps: GST_BPS,
                taxMinor: tax,
                totalMinor: target.gross,
              },
            ],
          },
        },
      });
      await postLedger(
        db,
        {
          kind: "REFUND",
          idempotencyKey: `refund:${refund.id}`,
          paymentId: payment.id,
          orderItemId: item.id,
          refundId: refund.id,
        },
        [
          { accountId: platformTax.id, direction: "DEBIT", amountMinor: tax },
          { accountId: seller.id, direction: "DEBIT", amountMinor: sellerEarnings },
          { accountId: platformRevenue.id, direction: "DEBIT", amountMinor: platformFee },
          { accountId: platformClearing.id, direction: "CREDIT", amountMinor: target.gross },
        ],
      );
      await db.orderItem.update({
        where: { id: item.id },
        data: { fulfillmentStatus: "REFUNDED" },
      });
      await db.payment.update({ where: { id: payment.id }, data: { status: "REFUNDED" } });
      await db.enrollmentGrant.updateMany({
        where: { orderItemId: item.id, revokedAt: null },
        data: { revokedAt: daysAgo(6), revokeReason: "REFUNDED" },
      });
    }
  };

  const [sql, pg, pipes] = await Promise.all(courses.map(courseTarget));
  await placeOrder("o1", learners[2], sql, "PAID");
  await placeOrder("o2", learners[3], pg, "PAID");
  await placeOrder("o3", learners[4], pipes, "REFUNDED");
  await placeOrder("o4", learners[5], sql, "PENDING_PAYMENT");
  await placeOrder("o5", learners[0], projectTarget, "PAID");

  // ── Mentor review and fee on the purchased project ──────────────────
  const projectRun = await db.projectRun.findFirst({
    where: { userId: learners[0].id, projectId: sprint.id },
  });
  if (
    projectRun &&
    !(await db.mentorAssignment.findFirst({ where: { projectRunId: projectRun.id } }))
  ) {
    const feeOf = (reviewKind: "MENTOR_CHECKPOINT" | "MENTOR_FINAL") =>
      commercials.mentorFees.find((f) => f.tier === sprint.project!.tier &&f.reviewKind === reviewKind)!
        .amountMinor;
    const assignment = await db.mentorAssignment.create({
      data: {
        projectRunId: projectRun.id,
        mentorProfileId: mentor.id,
        assignedById: admin.id,
        checkpointFeeMinor: feeOf("MENTOR_CHECKPOINT"),
        finalFeeMinor: feeOf("MENTOR_FINAL"),
        // A Sprint has no defense, so no fee for one.
        defenseFeeMinor: null,
      },
    });
    const criteria = await db.rubricCriterion.findMany({ where: { rubricId: sprintVersion.rubricId } });
    // The scores go in before the review completes: a completed review is final.
    const review = await db.projectReview.create({
      data: {
        projectRunId: projectRun.id,
        mentorAssignmentId: assignment.id,
        kind: "MENTOR_FINAL",
        reviewerId: mentorUser.id,
        rubricScores: {
          create: criteria.map((c) => ({ rubricCriterionId: c.id, scoreBps: 8600 })),
        },
      },
    });
    await db.projectReview.update({
      where: { id: review.id },
      data: {
        status: "COMPLETED",
        decision: "PASS",
        overallScoreBps: 8600,
        minutesSpent: 45,
        summary: "Solid sync design; the offline queue needs more conflict tests.",
        completedAt: daysAgo(1),
      },
    });
    const mentorAccount = await ensureLedgerAccount(db, "EARNINGS_PAYABLE", {
      mentorProfileId: mentor.id,
    });
    await postLedger(
      db,
      {
        kind: "MENTOR_FEE",
        idempotencyKey: `mentor-fee:${review.id}`,
        projectRunId: projectRun.id,
        projectReviewId: review.id,
      },
      [
        {
          accountId: platformRevenue.id,
          direction: "DEBIT",
          amountMinor: assignment.finalFeeMinor,
        },
        {
          accountId: mentorAccount.id,
          direction: "CREDIT",
          amountMinor: assignment.finalFeeMinor,
        },
      ],
    );
  }

  // ── One paid-out payout for Northwind (earnings from the first sale) ─
  const northwind = await ensureLedgerAccount(db, "EARNINGS_PAYABLE", { organizationId: org.id });
  if (!(await db.payout.findFirst({ where: { accountId: northwind.id } }))) {
    const sale = await db.ledgerEntry.findFirst({
      where: { accountId: northwind.id, direction: "CREDIT", transaction: { kind: "SALE" } },
    });
    if (sale) {
      const payout = await db.payout.create({
        data: {
          accountId: northwind.id,
          amountMinor: sale.amountMinor,
          status: "PAID",
          method: "MANUAL",
          providerRef: "seed_payout_1",
          periodStart: daysAgo(30),
          initiatedById: admin.id,
          approvedById: admin.id,
          processedAt: daysAgo(5),
          items: { create: { ledgerEntryId: sale.id, amountMinor: sale.amountMinor } },
        },
      });
      await postLedger(
        db,
        { kind: "PAYOUT", idempotencyKey: `payout:${payout.id}`, payoutId: payout.id },
        [
          { accountId: northwind.id, direction: "DEBIT", amountMinor: sale.amountMinor },
          { accountId: platformClearing.id, direction: "CREDIT", amountMinor: sale.amountMinor },
        ],
      );
    }
  }

  // ── Refunds, a dispute and money waiting for a seller ───────────────
  // After the payout above, so that it never takes one of these sales.
  const buyer = (local: string, name: string) =>
    ensureUser(db, seedEmail(local), `${name} (demo learner)`);
  const paymentOf = (ref: string) =>
    db.payment.findFirstOrThrow({
      where: { provider: "RAZORPAY", providerOrderRef: `seed_order_${ref}` },
      include: { order: { include: { items: true } } },
    });

  const asking = await buyer("refund-waiting", "Pooja");
  await placeOrder("o6", asking, sql, "PAID");
  const stuck = await buyer("refund-failed", "Imran");
  await placeOrder("o7", stuck, pg, "PAID");
  for (const [ref, requester, failed] of [
    ["o6", asking, false],
    ["o7", stuck, true],
  ] as const) {
    const payment = await paymentOf(ref);
    if (await db.refund.findFirst({ where: { paymentId: payment.id } })) continue;
    await db.refund.create({
      data: {
        paymentId: payment.id,
        orderItemId: payment.order!.items[0].id,
        amountMinor: payment.amountMinor,
        reason: "WITHIN_WINDOW",
        requestedById: requester.id,
        ...(failed
          ? {
              status: "FAILED",
              decidedById: admin.id,
              decidedAt: daysAgo(1),
              failureReason: "The payment company refused the refund (demo).",
            }
          : { note: "I joined the wrong course." }),
      },
    });
  }

  await placeOrder("o8", await buyer("disputing", "Gaurav"), pipes, "PAID");
  const disputed = await paymentOf("o8");
  await db.paymentDispute.upsert({
    where: {
      provider_providerDisputeRef: { provider: "RAZORPAY", providerDisputeRef: "seed_disp_1" },
    },
    update: {},
    create: {
      mode: "TEST",
      providerDisputeRef: "seed_disp_1",
      providerPaymentRef: disputed.providerPaymentRef!,
      paymentId: disputed.id,
      status: "OPEN",
      reason: "Not recognised by the customer",
      amountMinor: disputed.amountMinor,
      respondBy: daysFromNow(5),
      lastEventAt: new Date(),
    },
  });

  // Sold long enough ago that the demo academy can be paid for it now.
  const fullstackPrice = await db.price.findFirstOrThrow({
    where: { productId: demoEnrollmentCourse.id, cohortId: null, currency: INR, region: null },
  });
  await placeOrder(
    "o9",
    await buyer("old-sale", "Lakshmi"),
    {
      kind: "COURSE",
      id: demoEnrollmentCourse.id,
      title: demoEnrollmentCourse.title,
      orgId: demo.id,
      priceId: fullstackPrice.id,
      gross: fullstackPrice.amountMinor,
    },
    "PAID",
    60,
  );

  // ── A cart with something in it ─────────────────────────────────────
  if (!(await db.cart.findFirst({ where: { userId: learners[0].id, status: "ACTIVE" } }))) {
    await db.cart.create({
      data: {
        userId: learners[0].id,
        items: { create: [{ productType: "COURSE", productId: pipes.id }] },
      },
    });
  }

  // ── A class that is open now, and one still ahead ───────────────────
  const running = await db.cohort.upsert({
    where: { courseId_slug: { courseId: courses[1].id, slug: "running" } },
    update: {},
    create: {
      organizationId: org.id,
      courseId: courses[1].id,
      name: "Running Cohort",
      slug: "running",
      startsAt: daysAgo(7),
      endsAt: daysFromNow(30),
      // Not OPEN, so the course page offers no seat in it.
      status: "RUNNING",
    },
  });
  if (
    !(await db.enrollment.findFirst({ where: { userId: learners[0].id, cohortId: running.id } }))
  ) {
    await db.enrollment.create({
      data: {
        sellerOrganizationId: org.id,
        userId: learners[0].id,
        courseId: courses[1].id,
        cohortId: running.id,
        grants: { create: { source: "FREE" } },
      },
    });
  }
  for (const [title, scheduledStartAt] of [
    ["Office hours", new Date()],
    ["Vacuum, worked through", daysFromNow(2)],
  ] as const) {
    if (await db.liveSession.findFirst({ where: { cohortId: running.id, title } })) continue;
    await db.liveSession.create({
      data: {
        organizationId: org.id,
        purpose: "COHORT_CLASS",
        courseId: courses[1].id,
        cohortId: running.id,
        title,
        scheduledStartAt,
        scheduledEndAt: new Date(scheduledStartAt.getTime() + 3 * 3_600_000),
        joinUrl: "https://meet.google.com/abc-defg-hij",
        hostId: instructor.id,
      },
    });
  }

  await seedScreenStates(db, commercials, {
    projectId: sprint.id,
    mentorProfileId: mentor.id,
    mentorUserId: mentorUser.id,
    adminId: admin.id,
    passedUserId: learners[0].id,
  });
  await seedDefenseStates(db, commercials, {
    mentorProfileId: mentor.id,
    mentorUserId: mentorUser.id,
    adminId: admin.id,
  });

  console.log(
    "  ✓ Northwind Studio, mentor, learners, orders (paid, pending, refunded, project), payout, states to photograph",
  );
}
