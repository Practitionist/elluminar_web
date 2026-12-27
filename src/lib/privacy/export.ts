import "server-only";

import { env } from "@/env";
import type { Prisma } from "@/generated/prisma/client";
import { deriveDeviceLabel } from "@/lib/auth/device-label";
import { BRAND } from "@/lib/brand";
import { isStartedByStaff } from "@/lib/commerce/refund-terms";
import { db } from "@/lib/db";
import { formatMoney } from "@/lib/money";
import type { CopyPart } from "@/lib/privacy/personal-data";
import { COPY_NOTE } from "@/lib/privacy/words";
import { getSignedReadUrl, isStorageConfigured } from "@/lib/storage";

/**
 * A person's copy of their data (ADR 0038): everything they gave us or that is about them. Every column is named here, so a
 * new one is not given out by accident. Left out: names of other people, what others wrote to each other, notes of staff,
 * anything about fraud, passwords and other secrets, and whether a quiz answer was right, which the studio decides to show.
 * Which table is in which part, and why some are in none: `personal-data.ts`.
 *
 * It is made while the person waits and stored nowhere.
 */

/** Long enough to click through a list, short enough that a file left in a downloads folder opens nothing later. */
const FILE_LINK_SECONDS = 3600;
/** Addresses signed at the same time. */
const SIGN_AT_ONCE = 10;

const title = { select: { title: true } } as const;
const named = { select: { displayName: true } } as const;

type Copy = { [Part in CopyPart]: unknown };

export async function buildCopy(userId: string, now = new Date()) {
  const [person, learning, money, talk, rest] = await Promise.all([
    aboutThem(userId),
    whatTheyLearned(userId),
    whatTheyPaid(userId),
    whatTheySaid(userId),
    whatElse(userId),
  ]);
  const parts: Copy = { ...person, ...learning, ...money, ...talk, ...rest };
  return { madeBy: BRAND.name, madeAt: now, about: COPY_NOTE, ...parts };
}

/** As the file's text. Dates are in UTC. */
export const copyAsText = (copy: Awaited<ReturnType<typeof buildCopy>>) => JSON.stringify(copy, null, 2);

async function aboutThem(userId: string) {
  const { email } = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
  const [account, devices, waysToSignIn, memberships, seats, programs, redemptions, invited, invitedOthers] = await Promise.all([
    db.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        id: true, name: true, email: true, emailVerified: true, image: true, phone: true, timezone: true, locale: true,
        createdAt: true, adultConfirmedAt: true, banned: true, banReason: true,
      },
    }),
    db.session.findMany({
      where: { userId },
      select: {
        userAgent: true, ipAddress: true, createdAt: true, updatedAt: true, expiresAt: true,
        // Not the keys: whoever has them could write to the browser.
        browserSubscription: { select: { endpoint: true, createdAt: true, lastOkAt: true } },
      },
    }),
    db.account.findMany({ where: { userId }, select: { providerId: true, createdAt: true } }),
    db.membership.findMany({
      where: { userId },
      select: { role: true, status: true, leftName: true, leftEmail: true, createdAt: true, organization: named },
    }),
    db.licenseSeat.findMany({
      where: { userId },
      select: { inviteEmail: true, status: true, assignedAt: true, activatedAt: true, revokedAt: true, organization: named },
    }),
    db.programEnrollment.findMany({
      where: { userId },
      select: {
        status: true, enrolledAt: true, completedAt: true, finalGrade: true,
        programGroup: { select: { name: true, program: title } },
      },
    }),
    db.poolRedemption.findMany({
      where: { userId },
      select: { amountMinor: true, createdAt: true, product: title, organization: named },
    }),
    db.invitation.findMany({
      where: { OR: [{ acceptedById: userId }, { movedToUserId: userId }, { email }] },
      select: { email: true, role: true, status: true, createdAt: true, respondedAt: true, organization: named },
    }),
    db.invitation.count({ where: { inviterId: userId } }),
  ]);
  const { banned, banReason, ...own } = account;
  return {
    // The reason is what the person was told in the email about it.
    account: { ...own, blocked: banned ? { reason: banReason } : null },
    devices: devices.map(({ userAgent, ...d }) => ({ device: deriveDeviceLabel(userAgent), browser: userAgent, ...d })),
    waysToSignIn: waysToSignIn.map((a) => ({
      with: a.providerId === "credential" ? "email and password" : a.providerId,
      since: a.createdAt,
    })),
    organisations: {
      memberships: memberships.map(({ organization, ...m }) => ({ organisation: organization.displayName, ...m })),
      seats: seats.map(({ organization, ...s }) => ({ organisation: organization.displayName, ...s })),
      programs: programs.map(({ programGroup, ...p }) => ({
        program: programGroup.program.title,
        group: programGroup.name,
        ...p,
      })),
      chosenWithCredit: redemptions.map((r) => ({
        what: r.product.title,
        organisation: r.organization.displayName,
        amount: formatMoney(r.amountMinor),
        at: r.createdAt,
      })),
    },
    invitations: {
      toYou: invited.map(({ organization, ...i }) => ({ organisation: organization.displayName, ...i })),
      youSent: invitedOthers,
    },
  };
}

async function whatTheyLearned(userId: string) {
  const [courses, quizzes, homework, projects, certificates, portfolio, givenUp, files] = await Promise.all([
    db.enrollment.findMany({
      where: { userId },
      orderBy: { activatedAt: "asc" },
      select: {
        activatedAt: true, completedAt: true, progressBps: true, lastActivityAt: true,
        course: { select: { product: title } },
        cohort: { select: { name: true } },
        grants: { select: { source: true, startsAt: true, expiresAt: true, revokedAt: true, revokeReason: true } },
        lessonProgress: {
          select: { status: true, secondsWatched: true, lastPositionSec: true, completedAt: true, lesson: title },
        },
      },
    }),
    db.quizAttempt.findMany({
      where: { userId },
      orderBy: { startedAt: "asc" },
      select: {
        attemptNo: true, startedAt: true, submittedAt: true, scorePoints: true, maxPoints: true, passed: true,
        quiz: title,
        answers: {
          select: {
            textAnswer: true,
            question: { select: { prompt: true } },
            selections: { select: { option: { select: { label: true } } } },
          },
        },
      },
    }),
    db.assignmentSubmission.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
      select: {
        attemptNo: true, text: true, repoUrl: true, url: true, status: true, submittedAt: true, late: true,
        scorePoints: true, feedback: true, gradedAt: true, assignment: title,
      },
    }),
    db.projectRun.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
      select: {
        status: true, source: true, startedAt: true, mentorKickoffAt: true, kickoffOutcome: true, dueAt: true,
        completedAt: true, finalScoreBps: true, repoUrl: true,
        project: { select: { product: title } },
        stepSubmissions: {
          orderBy: { submittedAt: "asc" },
          select: {
            attemptNo: true, notes: true, repoUrl: true, artifactUrl: true, status: true, submittedAt: true,
            projectStep: title,
          },
        },
        projectReviews: {
          // What the student reads on the page of the project. A second opinion is for staff.
          where: { status: "COMPLETED", secondMarkOfId: null },
          orderBy: { completedAt: "asc" },
          select: {
            kind: true, decision: true, overallScoreBps: true, summary: true, completedAt: true,
            rubricScores: { select: { scoreBps: true, rubricCriterion: { select: { name: true } } } },
            appeal: { select: { reason: true, status: true, createdAt: true, decidedAt: true, decisionNote: true } },
          },
        },
        dayCredits: { select: { reason: true, days: true, createdAt: true } },
        liveSessions: {
          where: { mentorAssignmentId: { not: null } },
          orderBy: { scheduledStartAt: "asc" },
          select: { purpose: true, scheduledStartAt: true, outcome: true },
        },
      },
    }),
    db.credential.findMany({
      where: { userId },
      select: {
        kind: true, verificationCode: true, holderName: true, title: true, issuerName: true, description: true, grade: true,
        showScores: true, issuedAt: true, expiresAt: true, revokedAt: true, revokeReason: true,
      },
    }),
    db.portfolioProfile.findUnique({
      where: { userId },
      select: {
        slug: true, headline: true, about: true, visibility: true, inSearch: true, sharedAt: true, hiddenReason: true,
        hiddenAt: true, createdAt: true, updatedAt: true,
        links: { orderBy: { position: "asc" }, select: { label: true, url: true } },
        items: { orderBy: { position: "asc" }, select: { workUrl: true, credential: { select: { title: true, verificationCode: true } } } },
      },
    }),
    db.portfolioHeldAddress.findMany({ where: { userId }, select: { heldUntil: true } }),
    filesOf(userId),
  ]);
  return {
    courses: courses.map(({ course, cohort, grants, lessonProgress, progressBps, ...e }) => ({
      course: course.product.title,
      cohort: cohort?.name ?? null,
      progressPercent: progressBps / 100,
      ...e,
      access: grants,
      lessons: lessonProgress.map(({ lesson, ...p }) => ({ lesson: lesson.title, ...p })),
    })),
    quizzes: quizzes.map(({ quiz, answers, ...a }) => ({
      quiz: quiz.title,
      ...a,
      answers: answers.map((x) => ({
        question: x.question.prompt,
        yourAnswer: x.textAnswer ?? x.selections.map((s) => s.option.label),
      })),
    })),
    homework: homework.map(({ assignment, ...s }) => ({ assignment: assignment.title, ...s })),
    projects: projects.map(({ project, stepSubmissions, projectReviews, dayCredits, liveSessions, finalScoreBps, ...run }) => ({
      project: project.product.title,
      ...run,
      finalScorePercent: percent(finalScoreBps),
      handedIn: stepSubmissions.map(({ projectStep, ...s }) => ({ step: projectStep.title, ...s })),
      reviews: projectReviews.map(({ overallScoreBps, rubricScores, ...r }) => ({
        ...r,
        scorePercent: percent(overallScoreBps),
        scores: rubricScores.map((s) => ({ criterion: s.rubricCriterion.name, scorePercent: percent(s.scoreBps) })),
      })),
      daysAdded: dayCredits,
      calls: liveSessions,
    })),
    certificates: certificates.map((c) => ({ ...c, page: `${env.NEXT_PUBLIC_APP_URL}/verify/${c.verificationCode}` })),
    portfolio: portfolio && {
      ...portfolio,
      items: portfolio.items.map(({ credential, workUrl }) => ({ ...credential, workUrl })),
      // Which ones they were is not stored in a form that can be read.
      addressesYouGaveUp: givenUp,
    },
    files,
  };
}

const percent = (bps: number | null) => (bps === null ? null : bps / 100);

/** Files they handed in or uploaded, each with an address that works for an hour. */
async function filesOf(userId: string) {
  const files = await db.mediaAsset.findMany({
    where: { uploadedById: userId, status: "READY" },
    orderBy: { createdAt: "asc" },
    select: { id: true, filename: true, mime: true, sizeBytes: true, createdAt: true, storage: true, url: true },
  });
  const listed = [];
  for (let i = 0; i < files.length; i += SIGN_AT_ONCE) {
    listed.push(
      ...(await Promise.all(
        files.slice(i, i + SIGN_AT_ONCE).map(async ({ id, storage, url, sizeBytes, ...file }) => ({
          ...file,
          sizeBytes: Number(sizeBytes),
          link:
            storage === "EXTERNAL_URL"
              ? url
              : isStorageConfigured()
                ? // One that can't be signed is still on the list; `getSignedReadUrl` has reported it.
                  await getSignedReadUrl(id, FILE_LINK_SECONDS).catch(() => null)
                : null,
        })),
      )),
    );
  }
  return listed;
}

const invoiceSelect = {
  kind: true, number: true, issuedAt: true, currency: true, buyerName: true, buyerAddress: true, buyerGstin: true,
  taxableMinor: true, cgstMinor: true, sgstMinor: true, igstMinor: true, totalMinor: true, voidedAt: true,
  lines: { select: { description: true, quantity: true, totalMinor: true } },
} satisfies Prisma.InvoiceSelect;

const paymentSelect = {
  provider: true, providerPaymentRef: true, method: true, amountMinor: true, currency: true, status: true, capturedAt: true,
  failureMessage: true,
  refunds: {
    select: {
      amountMinor: true, currency: true, reason: true, note: true, status: true, createdAt: true, processedAt: true,
      requestedById: true, refusalReason: true,
    },
  },
} satisfies Prisma.PaymentSelect;

type PaymentRow = Prisma.PaymentGetPayload<{ select: typeof paymentSelect }>;
type InvoiceRow = Prisma.InvoiceGetPayload<{ select: typeof invoiceSelect }>;

const paymentFor = (userId: string) => ({ amountMinor, currency, refunds, ...p }: PaymentRow) => ({
  ...p,
  amount: formatMoney(amountMinor, currency),
  refunds: refunds.map(({ note, requestedById, refusalReason, ...r }) => ({
    reason: r.reason,
    status: r.status,
    askedAt: r.createdAt,
    processedAt: r.processedAt,
    amount: formatMoney(r.amountMinor, r.currency),
    // Their own words. Staff write into the same column when they start a refund, and did when they refused one, before
    // the reason had its own.
    youWrote: requestedById === userId && (r.status !== "REJECTED" || refusalReason) ? note : null,
    // Of a refund that staff started: the person was told this.
    ourReason: isStartedByStaff({ requestedById }, userId) ? note : null,
    whyRefused: refusalReason,
  })),
});

const invoice = ({ currency, lines, taxableMinor, cgstMinor, sgstMinor, igstMinor, totalMinor, ...i }: InvoiceRow) => ({
  ...i,
  beforeTax: formatMoney(taxableMinor, currency),
  tax: formatMoney(cgstMinor + sgstMinor + igstMinor, currency),
  total: formatMoney(totalMinor, currency),
  lines: lines.map((l) => ({ what: l.description, quantity: l.quantity, total: formatMoney(l.totalMinor, currency) })),
});

async function whatTheyPaid(userId: string) {
  const [carts, orders, memberships] = await Promise.all([
    db.cart.findMany({
      where: { userId, status: "ACTIVE" },
      select: { items: { select: { quantity: true, addedAt: true, product: title } } },
    }),
    db.order.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
      select: {
        orderNo: true, status: true, currency: true, subtotalMinor: true, discountMinor: true, taxMinor: true,
        totalMinor: true, billingName: true, billingEmail: true, billingPhone: true, billingGstin: true,
        billingAddressLine1: true, billingAddressLine2: true, billingCity: true, billingStateCode: true,
        billingPostalCode: true, createdAt: true, paidAt: true,
        items: { select: { title: true, quantity: true, totalMinor: true, refundableUntil: true } },
        couponRedemptions: { select: { discountMinor: true, coupon: { select: { code: true } } } },
        payments: { select: paymentSelect },
        invoices: { select: invoiceSelect },
      },
    }),
    db.subscription.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
      select: {
        status: true, interval: true, billingStateCode: true, billingGstin: true, currentPeriodStart: true,
        currentPeriodEnd: true, cancelAtPeriodEnd: true, cancelledAt: true, endedAt: true, createdAt: true,
        plan: { select: { product: title } },
        credits: { select: { creditType: true, periodStart: true, grantedCount: true, usedCount: true } },
        payments: { select: paymentSelect },
        invoices: { select: invoiceSelect },
      },
    }),
  ]);
  const payment = paymentFor(userId);
  return {
    cart: carts.flatMap((c) => c.items.map((i) => ({ what: i.product.title, quantity: i.quantity, addedAt: i.addedAt }))),
    orders: orders.map(
      ({ currency, items, payments, invoices, couponRedemptions, subtotalMinor, discountMinor, taxMinor, totalMinor, ...o }) => ({
        ...o,
        beforeDiscount: formatMoney(subtotalMinor, currency),
        discount: formatMoney(discountMinor, currency),
        taxIncluded: formatMoney(taxMinor, currency),
        total: formatMoney(totalMinor, currency),
        items: items.map((i) => ({
          what: i.title,
          quantity: i.quantity,
          total: formatMoney(i.totalMinor, currency),
          refundableUntil: i.refundableUntil,
        })),
        coupons: couponRedemptions.map((c) => ({ code: c.coupon.code, discount: formatMoney(c.discountMinor, currency) })),
        payments: payments.map(payment),
        invoices: invoices.map(invoice),
      }),
    ),
    memberships: memberships.map(({ plan, payments, invoices, ...s }) => ({
      plan: plan.product.title,
      ...s,
      payments: payments.map(payment),
      invoices: invoices.map(invoice),
    })),
  };
}

async function whatTheySaid(userId: string) {
  const { email } = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
  const [reviews, reviewReports, waiting, threads, posts, chats, messages, reports, blocks, chatAccount] = await Promise.all([
    db.productReview.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
      select: {
        source: true, stars: true, body: true, showName: true, saysPassed: true, status: true, takenDownReason: true,
        answer: true, answeredAt: true, createdAt: true, editedAt: true, deletedAt: true, product: title,
        versions: { orderBy: { replacedAt: "asc" }, select: { stars: true, body: true, replacedAt: true } },
      },
    }),
    db.productReviewReport.findMany({
      where: { reporterId: userId },
      select: { reason: true, createdAt: true, review: { select: { product: title } } },
    }),
    db.productInterest.findMany({
      where: { OR: [{ userId }, { email }] },
      select: { createdAt: true, confirmedAt: true, stoppedAt: true, product: title, cohort: { select: { name: true } } },
    }),
    db.discussionThread.findMany({
      where: { authorId: userId },
      orderBy: { createdAt: "asc" },
      select: { title: true, body: true, kind: true, status: true, createdAt: true, course: { select: { product: title } } },
    }),
    db.discussionPost.findMany({
      where: { authorId: userId },
      orderBy: { createdAt: "asc" },
      // Not the question it answers: that is somebody else's.
      select: { body: true, status: true, createdAt: true },
    }),
    db.chatMember.findMany({
      where: { userId },
      select: { side: true, createdAt: true, leftAt: true, mutedAt: true, lastReadAt: true, chat: { select: chatName } },
    }),
    db.chatMessage.findMany({
      where: { authorId: userId },
      orderBy: { sentAt: "asc" },
      select: { body: true, announcement: true, sentAt: true, deletedAt: true, chat: { select: chatName } },
    }),
    db.chatReport.findMany({
      where: { reporterId: userId },
      select: { reason: true, details: true, createdAt: true, closedAt: true },
    }),
    db.chatBlock.count({ where: { blockerId: userId } }),
    db.chatAccount.findUnique({ where: { userId }, select: { createdAt: true, lastConnectedAt: true } }),
  ]);
  return {
    reviews: {
      written: reviews.map(({ product, answer, answeredAt, versions, ...r }) => ({
        about: product.title,
        ...r,
        // Everyone can read it on the page.
        answerOfTheStudio: answer,
        answeredAt,
        before: versions,
      })),
      reportsYouMade: reviewReports.map(({ review, ...r }) => ({ about: review.product.title, ...r })),
    },
    waitingFor: waiting.map(({ product, cohort, ...w }) => ({ what: product.title, cohort: cohort?.name ?? null, ...w })),
    discussions: {
      questions: threads.map(({ course, ...t }) => ({ course: course?.product.title ?? null, ...t })),
      replies: posts,
    },
    chat: {
      account: chatAccount,
      chats: chats.map(({ chat, ...m }) => ({ chat: nameOf(chat), ...m })),
      messages: messages.map(({ chat, ...m }) => ({ chat: nameOf(chat), ...m })),
      reportsYouMade: reports,
      peopleYouBlocked: blocks,
    },
  };
}

const chatName = {
  projectRun: { select: { project: { select: { product: title } } } },
  cohort: { select: { name: true, course: { select: { product: title } } } },
} satisfies Prisma.ChatSelect;

const nameOf = ({ projectRun, cohort }: Prisma.ChatGetPayload<{ select: typeof chatName }>) =>
  projectRun?.project.product.title ?? (cohort ? `${cohort.course.product.title}, ${cohort.name}` : "");

async function whatElse(userId: string) {
  const [mentor, reviewsGiven, made, teaches, wrote, classes, emails, notices, choices, quietHours, browserMessages, complaints, requests, actions, consent] =
    await Promise.all([
      db.mentorProfile.findUnique({
        where: { userId },
        select: {
          headline: true, bio: true, expertiseTags: true, level: true, status: true, appliedAt: true, vettedAt: true,
          maxActiveRuns: true, decisionReason: true,
          assignments: {
            orderBy: { assignedAt: "asc" },
            select: {
              role: true, assignedAt: true, unassignedAt: true, kickoffUrl: true, feeCurrency: true, checkpointFeeMinor: true,
              finalFeeMinor: true, defenseFeeMinor: true,
              projectRun: { select: { project: { select: { product: title } } } },
            },
          },
          ledgerAccounts: {
            select: {
              payouts: {
                orderBy: { createdAt: "asc" },
                select: { amountMinor: true, currency: true, status: true, method: true, providerRef: true, processedAt: true },
              },
            },
          },
        },
      }),
      // Without the words: they are about a student's work, and can name the student.
      db.projectReview.findMany({
        where: { reviewerId: userId, status: "COMPLETED" },
        orderBy: { completedAt: "asc" },
        select: { kind: true, completedAt: true, projectRun: { select: { project: { select: { product: title } } } } },
      }),
      db.product.findMany({
        where: { createdById: userId },
        select: { type: true, title: true, status: true, createdAt: true, organization: named },
      }),
      db.courseInstructor.findMany({ where: { userId }, select: { course: { select: { product: title } } } }),
      db.project.findMany({ where: { authorId: userId }, select: { product: title } }),
      db.liveSession.findMany({
        where: { hostId: userId, purpose: "COHORT_CLASS" },
        select: { title: true, scheduledStartAt: true, scheduledEndAt: true, status: true },
      }),
      db.outboxEmail.findMany({
        where: { userId },
        orderBy: { createdAt: "asc" },
        select: { subject: true, text: true, dueAt: true, status: true, sentAt: true },
      }),
      db.notification.findMany({
        where: { userId },
        orderBy: { createdAt: "asc" },
        select: { title: true, body: true, createdAt: true, readAt: true },
      }),
      db.noticePreference.findMany({
        where: { userId },
        select: { kind: true, channel: true, enabled: true, changedAt: true },
      }),
      db.noticeSettings.findUnique({ where: { userId }, select: { quietFrom: true, quietUntil: true, updatedAt: true } }),
      db.browserMessage.findMany({
        where: { subscription: { is: { userId } } },
        select: { kind: true, createdAt: true, status: true, lastAttemptAt: true },
      }),
      db.complaint.findMany({
        // Sent from their account. Not by the address alone: anybody can type one.
        where: { userId },
        select: {
          number: true, kind: true, status: true, name: true, email: true, reference: true, text: true, answer: true,
          createdAt: true, closedAt: true,
        },
      }),
      db.privacyRequest.findMany({
        where: { userId },
        select: {
          kind: true, status: true, createdAt: true, dueAt: true, startsAt: true, removeCertificates: true, keepReviews: true, outcomeNote: true,
          completedAt: true,
        },
      }),
      db.auditLog.findMany({
        where: { actorId: userId, actorKind: "USER" },
        orderBy: { createdAt: "asc" },
        select: { action: true, entityType: true, createdAt: true, requestContext: { select: { ip: true, userAgent: true } } },
      }),
      db.consentRecord.findMany({
        where: { userId },
        orderBy: { recordedAt: "asc" },
        select: {
          purpose: true, decision: true, recordedAt: true,
          noticeVersion: { select: { version: true, body: true } },
          organization: named,
          liveSession: title,
        },
      }),
    ]);
  return {
    mentoring: mentor && {
      ...mentorProfile(mentor),
      projects: mentor.assignments.map(
        ({ projectRun, feeCurrency, checkpointFeeMinor, finalFeeMinor, defenseFeeMinor, ...a }) => ({
          project: projectRun.project.product.title,
          ...a,
          fees: {
            stepReview: formatMoney(checkpointFeeMinor, feeCurrency),
            finalMarking: formatMoney(finalFeeMinor, feeCurrency),
            defense: defenseFeeMinor === null ? null : formatMoney(defenseFeeMinor, feeCurrency),
          },
        }),
      ),
      reviewsGiven: reviewsGiven.map(({ projectRun, ...r }) => ({ project: projectRun.project.product.title, ...r })),
      payouts: mentor.ledgerAccounts.flatMap((a) =>
        a.payouts.map(({ amountMinor, currency, ...p }) => ({ amount: formatMoney(amountMinor, currency), ...p })),
      ),
    },
    contentMade: {
      created: made.map(({ organization, ...p }) => ({ studio: organization?.displayName ?? null, ...p })),
      namedAsInstructorOf: teaches.map((t) => t.course.product.title),
      namedAsAuthorOf: wrote.map((p) => p.product.title),
      classesGiven: classes,
    },
    emails,
    notices: { received: notices, choices, quietHours, browserMessages },
    complaints,
    privacyRequests: requests,
    actions: actions.map(({ requestContext, ...a }) => ({
      ...a,
      address: requestContext?.ip ?? null,
      browser: requestContext?.userAgent ?? null,
    })),
    consent: consent.map(({ noticeVersion, organization, liveSession, ...c }) => ({
      ...c,
      about: organization?.displayName ?? liveSession?.title ?? null,
      version: noticeVersion.version,
      youWereShown: noticeVersion.body,
    })),
  };
}

const mentorProfile = ({ headline, bio, expertiseTags, level, status, appliedAt, vettedAt, maxActiveRuns, decisionReason }: {
  headline: string;
  bio: string | null;
  expertiseTags: string[];
  level: string;
  status: string;
  appliedAt: Date;
  vettedAt: Date | null;
  maxActiveRuns: number;
  decisionReason: string | null;
}) => ({ headline, bio, expertiseTags, level, status, appliedAt, vettedAt, maxActiveRuns, decisionReason });
