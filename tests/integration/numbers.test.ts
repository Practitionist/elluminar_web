import { describe, expect, it } from "vitest";

import AdminNumbersPage from "@/app/(admin)/admin/numbers/page";
import CourseNumbersPage from "@/app/(studio)/studio/[tenantSlug]/courses/[courseId]/numbers/page";
import ProjectNumbersPage from "@/app/(studio)/studio/[tenantSlug]/projects/[projectId]/numbers/page";
import type { OrderStatus, ProviderMode } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { moneyByMonth } from "@/lib/numbers/money";
import { signUpPath } from "@/lib/numbers/path";
import { courseNumbers, projectNumbers } from "@/lib/numbers/studio";
import { erasedAddress } from "@/lib/privacy/erase";

import { renderPage, textOf } from "../support/render";
import {
  createCohort,
  createCourse,
  createLedgerAccount,
  createPlan,
  createProjectRun,
  createTenant,
  createUser,
  enrol,
} from "./support/fixtures";
import { actAs } from "./support/session";

/** Numbers for the owner and for studios (issue #53). Every history is small, invented, and counted by hand. */

const DAY = 86_400_000;
const NOW = new Date("2027-03-15T06:30:00Z");
const PRICE = 10_000n; // Invented.
const later = (from: Date, days: number) => new Date(from.getTime() + days * DAY);

let seq = 0;
/** Someone who counts. The people of `createUser` have a `.test` address, so they are demo people here. */
async function person(created: string | Date = new Date(), data: { emailVerified?: boolean } = {}) {
  seq += 1;
  return db.user.create({
    data: {
      name: `Asha Counted ${seq}`,
      email: `counted-${seq}@example.com`,
      emailVerified: true,
      createdAt: new Date(created),
      ...data,
    },
  });
}
type Person = Awaited<ReturnType<typeof person>>;
type Course = Awaited<ReturnType<typeof createCourse>>["course"];

/** An order of one course or more, with its payment. Paid when `status` says so. */
async function order(
  user: Person,
  courses: Course[],
  at: Date,
  opts: { status?: OrderStatus; mode?: ProviderMode; free?: boolean } = {},
) {
  const { status = "PAID", mode = "LIVE", free = false } = opts;
  const paidAt = ["PAID", "REFUNDED", "PARTIALLY_REFUNDED"].includes(status) ? at : null;
  const listed = PRICE * BigInt(courses.length);
  const total = free ? 0n : listed;
  seq += 1;
  return db.order.create({
    data: {
      userId: user.id,
      status,
      subtotalMinor: listed,
      discountMinor: listed - total,
      totalMinor: total,
      billingName: "Asha Counted",
      billingEmail: "asha@example.com",
      createdAt: at,
      paidAt,
      items: {
        create: courses.map((course) => ({
          productId: course.id,
          productType: "COURSE" as const,
          sellerOrganizationId: course.organizationId,
          title: course.title,
          unitAmountMinor: PRICE,
          discountMinor: free ? PRICE : 0n,
          totalMinor: free ? 0n : PRICE,
          refundRuleVersion: 1,
          fulfillmentStatus: paidAt ? ("FULFILLED" as const) : ("PENDING" as const),
        })),
      },
      ...(free
        ? {}
        : {
            payments: {
              create: {
                provider: "RAZORPAY" as const,
                mode,
                providerOrderRef: `order_numbers_${seq}`,
                providerPaymentRef: paidAt ? `pay_numbers_${seq}` : null,
                amountMinor: total,
                status: paidAt ? ("CAPTURED" as const) : ("CREATED" as const),
                capturedAt: paidAt,
              },
            },
          }),
    },
    include: { items: true, payments: true },
  });
}

const cart = (user: Person, at: Date, status: "ACTIVE" | "ABANDONED" | "CONVERTED" = "ACTIVE") =>
  db.cart.create({ data: { userId: user.id, status, createdAt: at } });

async function college() {
  const { tenant } = await createTenant({ type: "COLLEGE" });
  const license = await db.license.create({
    data: {
      organizationId: tenant.id,
      kind: "CATALOG",
      scopeAll: true,
      seats: 50,
      startsAt: later(new Date(), -100),
      endsAt: later(new Date(), 100),
      status: "ACTIVE",
      activatedAt: new Date(),
    },
  });
  const seat = (user: Person) =>
    db.licenseSeat.create({
      data: {
        organizationId: tenant.id,
        licenseId: license.id,
        userId: user.id,
        status: "ACTIVATED",
        activatedAt: new Date(),
      },
    });
  return { tenant, license, seat, grant: { source: "ORG_LICENSE" as const, licenseId: license.id } };
}

/** Eleven people who count and five who don't. The comments say what each one proves. */
async function signUps() {
  const { tenant } = await createTenant();
  const { course, lesson } = await createCourse(tenant.id);
  const homework = await db.courseAssignment.create({
    data: { organizationId: tenant.id, lessonId: lesson.id, title: "Homework", instructions: "Do it." },
  });

  // The whole path: cart after 1 day, order and payment after 2, lesson after 3, homework after 5, finished after 10.
  const whole = await person("2027-01-10T06:00:00Z");
  await cart(whole, later(whole.createdAt, 1), "CONVERTED");
  const bought = await order(whole, [course], later(whole.createdAt, 2));
  const learning = await enrol(whole, course.id, {
    progressBps: 10_000,
    completedAt: later(whole.createdAt, 10),
    grant: { source: "PURCHASE", orderItemId: bought.items[0]!.id },
  });
  await db.lessonProgress.create({
    data: {
      enrollmentId: learning.id,
      lessonId: lesson.id,
      status: "COMPLETED",
      createdAt: later(whole.createdAt, 3),
      completedAt: later(whole.createdAt, 10),
    },
  });
  await db.assignmentSubmission.create({
    data: {
      assignmentId: homework.id,
      userId: whole.id,
      enrollmentId: learning.id,
      status: "SUBMITTED",
      submittedAt: later(whole.createdAt, 5),
    },
  });

  // A cart that the timer marked as left still counts.
  const left = await person("2027-01-12T06:00:00Z");
  await cart(left, later(left.createdAt, 3), "ABANDONED");

  // An order that ran out is no purchase.
  const ranOut = await person("2027-01-20T06:00:00Z");
  await cart(ranOut, later(ranOut.createdAt, 1));
  await order(ranOut, [course], later(ranOut.createdAt, 1), { status: "EXPIRED" });

  // The last millisecond of January in India, and a purchase that was given back.
  const refunded = await person("2027-01-31T18:29:59.999Z");
  await order(refunded, [course], later(refunded.createdAt, 4), { status: "REFUNDED" });

  // The first moment of February in India, which is still January in UTC. Never confirmed.
  await person("2027-01-31T18:30:00Z", { emailVerified: false });

  // Erased after paying: no name, no confirmation, no cart, and an address that looks like a demo one.
  const erased = await person("2027-02-10T06:00:00Z");
  await order(erased, [course], later(erased.createdAt, 6));
  await db.user.update({
    where: { id: erased.id },
    data: { name: "Deleted account", email: erasedAddress(erased.id), emailVerified: false, erasedAt: new Date() },
  });

  // A college's student who finished the course is no buyer.
  const { seat, grant } = await college();
  const student = await person("2027-02-11T06:00:00Z");
  await seat(student);
  await enrol(student, course.id, { completedAt: new Date(), grant });

  // For free, and for free with a coupon: an order of zero is no purchase and no started order.
  const free = await person("2027-02-12T06:00:00Z");
  const own = await enrol(free, course.id);
  await db.lessonProgress.create({ data: { enrollmentId: own.id, lessonId: lesson.id, status: "IN_PROGRESS" } });
  const coupon = await person("2027-02-13T06:00:00Z");
  const zero = await order(coupon, [course], later(coupon.createdAt, 1), { free: true });
  await enrol(coupon, course.id, { grant: { source: "PURCHASE", orderItemId: zero.items[0]!.id } });

  // A test payment is no money.
  const tester = await person("2027-03-01T06:00:00Z");
  await order(tester, [course], later(tester.createdAt, 1), { mode: "TEST" });

  // A membership is a purchase without a cart and without an order.
  const plan = await createPlan("numbers", "Numbers");
  const member = await person("2027-03-02T06:00:00Z");
  await db.subscription.create({
    data: {
      userId: member.id,
      planId: plan.id,
      mode: "LIVE",
      providerSubRef: "sub_numbers",
      status: "ACTIVE",
      createdAt: later(member.createdAt, 1),
      payments: {
        create: {
          provider: "RAZORPAY",
          mode: "LIVE",
          providerPaymentRef: "pay_numbers_member",
          amountMinor: PRICE,
          status: "CAPTURED",
          capturedAt: later(member.createdAt, 1),
        },
      },
    },
  });

  // Nobody of these counts: too long ago, staff, a demo person, and a studio's team, today's and a former one.
  await person("2026-03-31T18:29:59Z");
  const staff = await person("2027-02-01T06:00:00Z");
  await db.user.update({ where: { id: staff.id }, data: { role: "STAFF" } });
  const demo = await createUser();
  await db.user.update({ where: { id: demo.id }, data: { createdAt: new Date("2027-02-01T06:00:00Z") } });
  for (const status of ["ACTIVE", "REMOVED"] as const) {
    const teacher = await person("2027-02-01T06:00:00Z");
    await db.membership.create({
      data: { organizationId: tenant.id, userId: teacher.id, role: "ORG_INSTRUCTOR", status },
    });
    await order(teacher, [course], later(teacher.createdAt, 1));
  }
}

const people = (row: { steps: Record<string, { people: number }> }) =>
  Object.values(row.steps).map((step) => step.people);
const days = (row: { steps: Record<string, { seconds: number | null }> }) =>
  Object.values(row.steps).map((step) => (step.seconds === null ? null : step.seconds / 86_400));

describe("from sign-up to the first purchase", () => {
  it("counts each step once for everyone who counts", async () => {
    await signUps();
    const { all, byPeriod } = await signUpPath("month", NOW);

    expect([all.accounts, all.organization, all.free]).toEqual([11, 1, 2]);
    // Account, confirmed, cart, ordered, paid, started, handed in, finished.
    expect(people(all)).toEqual([10, 9, 6, 5, 4, 1, 1, 1]);
    expect(days(all)).toEqual([null, null, 1, 2, 3, 3, 5, 10]);

    expect(byPeriod).toHaveLength(12);
    expect(byPeriod[0]).toMatchObject({ firstDay: "2026-04-01", accounts: 0 });
    const [january, february, march] = byPeriod.slice(-3);
    expect(january).toMatchObject({ firstDay: "2027-01-01", accounts: 4, organization: 0, free: 0 });
    expect(people(january!)).toEqual([4, 4, 4, 3, 2, 1, 1, 1]);
    expect(february).toMatchObject({ firstDay: "2027-02-01", accounts: 5, organization: 1, free: 2 });
    expect(people(february!)).toEqual([4, 3, 1, 1, 1, 0, 0, 0]);
    expect(march).toMatchObject({ firstDay: "2027-03-01", accounts: 2, organization: 0, free: 0 });
    expect(people(march!)).toEqual([2, 2, 1, 1, 1, 0, 0, 0]);
  });

  it("puts people into weeks that start on Monday in India", async () => {
    await signUps();
    const { byPeriod } = await signUpPath("week", NOW);
    expect(byPeriod).toHaveLength(52);
    const accounts = Object.fromEntries(byPeriod.filter((w) => w.accounts > 0).map((w) => [w.firstDay, w.accounts]));
    expect(accounts).toEqual({
      // The last day of March: before the 12 months of the other view, and within these 52 weeks.
      "2026-03-30": 1,
      "2027-01-04": 1,
      "2027-01-11": 1,
      "2027-01-18": 1,
      "2027-01-25": 1,
      "2027-02-01": 1,
      "2027-02-08": 4,
      "2027-03-01": 2,
    });
  });

  it("works with nobody there", async () => {
    const { all } = await signUpPath("month", NOW);
    expect(all.accounts).toBe(0);
    expect(people(all)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });
});

describe("paid and given back", () => {
  it("follows the ledger, by the Indian month in which it was booked", async () => {
    const { tenant } = await createTenant();
    const [one, two] = [await createCourse(tenant.id), await createCourse(tenant.id)];
    const buyer = await person("2026-12-01T06:00:00Z");
    const cash = await createLedgerAccount("GATEWAY_CLEARING");
    const revenue = await createLedgerAccount("PLATFORM_REVENUE");
    const book = (
      kind: "SALE" | "SUBSCRIPTION_SALE" | "REFUND" | "ADJUSTMENT",
      at: string,
      links: { paymentId?: string; orderItemId?: string; refundId?: string; subscriptionId?: string },
    ) => {
      const back = kind === "REFUND";
      seq += 1;
      return db.ledgerTransaction.create({
        data: {
          kind,
          idempotencyKey: `numbers:${seq}`,
          postedAt: new Date(at),
          ...links,
          entries: {
            create: [
              { accountId: cash.id, direction: back ? "CREDIT" : "DEBIT", amountMinor: PRICE },
              { accountId: revenue.id, direction: back ? "DEBIT" : "CREDIT", amountMinor: PRICE },
            ],
          },
        },
      });
    };

    // One order of two courses, in the last minute of January in India.
    const january = await order(buyer, [one.course, two.course], new Date("2027-01-31T18:29:00Z"));
    for (const item of january.items) {
      await book("SALE", "2027-01-31T18:29:00Z", { paymentId: january.payments[0]!.id, orderItemId: item.id });
    }
    const other = await person("2026-12-02T06:00:00Z");
    const february = await order(other, [one.course], new Date("2027-01-31T18:30:00Z"));
    const sale = { paymentId: february.payments[0]!.id, orderItemId: february.items[0]!.id };
    await book("SALE", "2027-01-31T18:30:00Z", sale);

    // Given back in March: it stays in January's sales. Another refund failed at the bank.
    const given = { paymentId: january.payments[0]!.id, orderItemId: january.items[0]!.id };
    const processed = await db.refund.create({
      data: { ...given, amountMinor: PRICE, reason: "WITHIN_WINDOW", status: "PROCESSED", processedAt: NOW },
    });
    await book("REFUND", "2027-03-02T06:00:00Z", { ...given, refundId: processed.id });
    const failed = await db.refund.create({
      data: { ...sale, amountMinor: PRICE, reason: "WITHIN_WINDOW", status: "FAILED" },
    });
    await book("REFUND", "2027-03-03T06:00:00Z", { ...sale, refundId: failed.id });
    await book("ADJUSTMENT", "2027-03-04T06:00:00Z", { orderItemId: sale.orderItemId, refundId: failed.id });

    // A test sale, an order that ran out, and a membership.
    const test = await order(other, [two.course], new Date("2027-02-05T06:00:00Z"), { mode: "TEST" });
    await book("SALE", "2027-02-05T06:00:00Z", { paymentId: test.payments[0]!.id, orderItemId: test.items[0]!.id });
    await order(other, [two.course], new Date("2027-02-06T06:00:00Z"), { status: "EXPIRED" });
    const plan = await createPlan("numbers", "Numbers");
    const subscription = await db.subscription.create({
      data: {
        userId: buyer.id,
        planId: plan.id,
        mode: "LIVE",
        providerSubRef: "sub_numbers",
        status: "ACTIVE",
        payments: {
          create: { provider: "RAZORPAY", mode: "LIVE", amountMinor: PRICE, status: "CAPTURED", capturedAt: NOW },
        },
      },
      include: { payments: true },
    });
    await book("SUBSCRIPTION_SALE", "2027-03-05T06:00:00Z", {
      paymentId: subscription.payments[0]!.id,
      subscriptionId: subscription.id,
    });

    const rows = await moneyByMonth(NOW);
    expect(rows).toHaveLength(12);
    const nothing = { orders: 0, ordersMinor: "0", charges: 0, chargesMinor: "0", returnedMinor: "0" };
    expect(rows.slice(-4)).toEqual([
      { ...nothing, firstDay: "2026-12-01" },
      { ...nothing, firstDay: "2027-01-01", orders: 1, ordersMinor: "20000" },
      { ...nothing, firstDay: "2027-02-01", orders: 1, ordersMinor: "10000" },
      { ...nothing, firstDay: "2027-03-01", charges: 1, chargesMinor: "10000", returnedMinor: "10000" },
    ]);
  });
});

describe("the page for the owner", () => {
  const page = (by?: string) => AdminNumbersPage({ searchParams: Promise.resolve({ by }) });

  it("is for platform admins only", async () => {
    const { owner } = await createTenant();
    actAs(owner);
    await expect(page()).rejects.toThrow("REDIRECT:/");
  });

  it("says what is not counted, and names nobody", async () => {
    await person();
    actAs(await createUser({ role: "admin" }));
    for (const by of [undefined, "week"]) {
      const text = textOf(await renderPage(page(by)));
      expect(text).toContain("Visits before someone makes an account are not counted");
      expect(text).toContain("Made an account");
      expect(text).not.toMatch(/Asha|example\.com/);
    }
  });
});

const words = (bars: Array<{ label: string; people: { words: string } }>) =>
  Object.fromEntries(bars.map((bar) => [bar.label, bar.people.words]));

/**
 * 29 people: 14 have finished no lesson, 6 the first of three, 4 two of them, 5 the course. Every group sits next to the
 * edge of its five, so one person too many would show: the team, a demo person and staff did two lessons as well.
 */
async function busyCourse() {
  const { tenant, owner } = await createTenant();
  const { course, section, lesson } = await createCourse(tenant.id);
  const lessons = [lesson];
  for (const position of [1, 2]) {
    lessons.push(
      await db.lesson.create({
        data: {
          organizationId: tenant.id,
          courseId: course.id,
          sectionId: section.id,
          type: position === 1 ? "QUIZ" : "ASSIGNMENT",
          title: `Lesson number ${position + 1}`,
          position,
        },
      }),
    );
  }
  const quiz = await db.quiz.create({
    data: { organizationId: tenant.id, lessonId: lessons[1]!.id, title: "Quiz" },
  });
  const homework = await db.courseAssignment.create({
    data: { organizationId: tenant.id, lessonId: lessons[2]!.id, title: "Homework", instructions: "Do it." },
  });
  const buyer = await college();

  const study = async (
    user: { id: string },
    finished: number,
    opts: { points?: number[]; marks?: number; viaCollege?: boolean } = {},
  ) => {
    const enrollment = await enrol(user, course.id, {
      progressBps: Math.round((finished * 10_000) / 3),
      completedAt: finished === 3 ? new Date() : undefined,
      grant: opts.viaCollege ? buyer.grant : {},
    });
    await db.lessonProgress.createMany({
      data: lessons.slice(0, finished).map((l) => ({
        enrollmentId: enrollment.id,
        lessonId: l.id,
        status: "COMPLETED" as const,
        completedAt: new Date(),
      })),
    });
    await db.quizAttempt.createMany({
      data: (opts.points ?? []).map((scorePoints, i) => ({
        quizId: quiz.id,
        userId: user.id,
        enrollmentId: enrollment.id,
        attemptNo: i + 1,
        seed: 1,
        maxPoints: 10,
        scorePoints,
        submittedAt: new Date(),
      })),
    });
    if (opts.marks !== undefined) {
      await db.assignmentSubmission.create({
        data: {
          assignmentId: homework.id,
          userId: user.id,
          enrollmentId: enrollment.id,
          status: "GRADED",
          submittedAt: new Date(),
          gradedAt: new Date(),
          scorePoints: opts.marks,
        },
      });
    }
    return enrollment;
  };

  const first = await person();
  await study(first, 0);
  // The same person in a cohort of the course is still one person.
  const cohort = await createCohort({ id: course.id, organizationId: tenant.id });
  await enrol(first, course.id, { cohortId: cohort.id });
  for (let i = 1; i < 14; i++) await study(await person(), 0, { viaCollege: i <= 7 });
  for (let i = 0; i < 6; i++) await study(await person(), 1);
  for (let i = 0; i < 4; i++) await study(await person(), 2, { points: [3] });
  // Their first try was bad: the best one counts. Four have marks for the homework.
  for (let i = 0; i < 5; i++) await study(await person(), 3, { points: [1, 9], marks: i < 4 ? 70 : undefined });
  const staff = await createUser({ role: "admin" });
  await db.user.update({ where: { id: staff.id }, data: { email: "staff@example.com" } });
  await db.user.update({ where: { id: owner.id }, data: { email: "owner@example.com" } });
  for (const user of [owner, staff, await createUser()]) await study(user, 2, { points: [3], marks: 70 });
  return { tenant, owner, course, lesson, staff, college: buyer.tenant };
}

describe("a course's numbers for its studio", () => {
  it("counts people in groups of five, without the team, demo people and staff", async () => {
    const { tenant, course, lesson } = await busyCourse();
    const numbers = (await courseNumbers(tenant.id, course.id))!;
    expect(numbers.joined.words).toBe("25 to 29");
    expect(words(numbers.progress)).toEqual({
      "No lesson finished yet": "10 to 14",
      "Less than half": "5 to 9",
      "Half or more": "fewer than 5",
      "Finished the course": "5 to 9",
    });
    expect(words(numbers.lessons)).toEqual({
      [lesson.title]: "15 to 19",
      "Lesson number 2": "5 to 9",
      "Lesson number 3": "5 to 9",
    });
    const [quiz] = numbers.quizzes;
    expect(quiz!.people.words).toBe("5 to 9");
    expect(words(quiz!.bars)).toEqual({
      "0 to 19%": "fewer than 5",
      "20 to 39%": "fewer than 5",
      "40 to 59%": "fewer than 5",
      "60 to 79%": "fewer than 5",
      "80 to 100%": "5 to 9",
    });
    expect(numbers.homework[0]!.people.words).toBe("fewer than 5");
  });

  it("gives nothing for four people, and nothing to another studio", async () => {
    const { tenant } = await createTenant();
    const { course } = await createCourse(tenant.id);
    for (let i = 0; i < 4; i++) await enrol(await person(), course.id);
    expect(await courseNumbers(tenant.id, course.id)).toBeNull();
    await enrol(await person(), course.id);
    expect((await courseNumbers(tenant.id, course.id))!.joined.words).toBe("5 to 9");
    const { tenant: other } = await createTenant();
    expect(await courseNumbers(other.id, course.id)).toBeNull();
  });

  it("is shown to the people who teach there, without a name and without the college", async () => {
    const { tenant, owner, course, college: buyer, staff } = await busyCourse();
    const props = (slug: string) => ({ params: Promise.resolve({ tenantSlug: slug, courseId: course.id }) });
    const member = async (organizationId: string, role: "ORG_ADMIN" | "ORG_INSTRUCTOR" | "ORG_STUDENT") => {
      const user = await createUser();
      await db.membership.create({ data: { organizationId, userId: user.id, role } });
      return user;
    };

    for (const user of [owner, await member(tenant.id, "ORG_ADMIN"), await member(tenant.id, "ORG_INSTRUCTOR"), staff]) {
      actAs(user);
      const text = textOf(await renderPage(CourseNumbersPage(props(tenant.slug))));
      expect(text).toContain("25 to 29");
      expect(text).toContain("Fewer than 5 people have a result so far.");
      expect(text).not.toMatch(/Asha|example\.com/);
      expect(text).not.toContain(buyer.displayName);
    }

    const other = await createTenant();
    for (const user of [await member(tenant.id, "ORG_STUDENT"), await createUser(), other.owner]) {
      actAs(user);
      await expect(CourseNumbersPage(props(tenant.slug))).rejects.toThrow("REDIRECT:");
    }
    // The studio of the address is theirs, the course is not.
    actAs(other.owner);
    await expect(CourseNumbersPage(props(other.tenant.slug))).rejects.toThrow("NOT_FOUND");
  });
});

describe("a project's numbers for its studio", () => {
  it("counts each person's newest time, by where they are, by step and by result", async () => {
    const { tenant, owner } = await createTenant();
    const { project, version, projectStep, projectRun } = await createProjectRun({
      organizationId: tenant.id,
      learnerId: (await person()).id,
    });
    const run = async (
      user: { id: string },
      status: "IN_PROGRESS" | "PASSED" | "FAILED" | "WITHDRAWN",
      opts: { score?: number; createdAt?: Date } = {},
    ) =>
      db.projectRun.create({
        data: {
          sellerOrganizationId: tenant.id,
          projectId: project.id,
          projectVersionId: version.id,
          userId: user.id,
          source: "ADMIN_GRANT",
          status,
          startedAt: later(new Date(), -12),
          mentorKickoffAt: later(new Date(), -10),
          dueAt: later(new Date(), -1),
          ...(opts.score === undefined ? {} : { completedAt: new Date(), finalScoreBps: opts.score }),
          ...(opts.createdAt ? { createdAt: opts.createdAt } : {}),
        },
      });
    const handIn = (projectRunId: string) =>
      db.stepSubmission.create({
        data: { projectRunId, projectVersionId: version.id, projectStepId: projectStep.id },
      });

    // 6 at work, one of whom handed something in; 5 passed; 4 did not; 2 stopped.
    await handIn(projectRun.id);
    for (let i = 0; i < 5; i++) await run(await person(), "IN_PROGRESS");
    for (let i = 0; i < 5; i++) {
      const user = await person();
      // Stopped the first time. Only the second counts.
      await run(user, "WITHDRAWN", { createdAt: later(new Date(), -50) });
      await handIn((await run(user, "PASSED", { score: 8500 })).id);
    }
    for (let i = 0; i < 4; i++) await run(await person(), "FAILED", { score: 3000 });
    for (let i = 0; i < 2; i++) await run(await person(), "WITHDRAWN");
    await run(owner, "FAILED", { score: 3000 });

    const numbers = (await projectNumbers(tenant.id, project.id))!;
    expect(numbers.joined.words).toBe("15 to 19");
    expect(words(numbers.standing)).toEqual({
      "Before the first call": "fewer than 5",
      "Working on it": "5 to 9",
      "Stopped or got their money back": "fewer than 5",
      "Finished and passed": "5 to 9",
      "Finished and did not pass": "fewer than 5",
    });
    expect(words(numbers.steps!.bars)).toEqual({ M1: "5 to 9" });
    expect(numbers.results.people.words).toBe("5 to 9");
    expect(words(numbers.results.bars)).toMatchObject({ "20 to 39%": "fewer than 5", "80 to 100%": "5 to 9" });

    actAs(owner);
    const text = textOf(
      await renderPage(
        ProjectNumbersPage({ params: Promise.resolve({ tenantSlug: tenant.slug, projectId: project.id }) }),
      ),
    );
    expect(text).toContain("15 to 19");
    expect(text).not.toMatch(/Asha|example\.com/);
    const other = await createTenant();
    actAs(other.owner);
    await expect(
      ProjectNumbersPage({ params: Promise.resolve({ tenantSlug: other.tenant.slug, projectId: project.id }) }),
    ).rejects.toThrow("NOT_FOUND");
  });
});
