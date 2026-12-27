import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addToCart } from "@/actions/cart";
import { confirmCheckout, createCheckout } from "@/actions/checkout";
import { cancelCohort, upsertCohort } from "@/actions/course";
import { notifyMe } from "@/actions/interests";
import { rescheduleLiveSession, scheduleLiveSession } from "@/actions/live";
import { preparePayout } from "@/actions/payouts";
import { decideRefund, requestRefund, settleFailedRefund } from "@/actions/refunds";
import AdminPayoutsPage from "@/app/(admin)/admin/payouts/page";
import OrdersPage from "@/app/(learn)/learn/orders/page";
import CoursePage from "@/app/(marketing)/courses/[tenantSlug]/[courseSlug]/page";
import { desiredChats } from "@/lib/chat/members";
import { requestCohortRefunds } from "@/lib/commerce/cohort-refunds";
import { sweepStuckRefunds } from "@/lib/commerce/refunds";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { payoutPositions } from "@/lib/commerce/payout-eligibility";
import { formatIstDate, formatIstDateTime, istDay, istDayStart } from "@/lib/ist";
import { sweepReminders } from "@/lib/reminders";
import { loadStaffWork } from "@/lib/staff-work";

import { renderPage, textOf } from "../support/render";
import { deliverWebhook } from "./support/checkout";
import { inDays, staffOn } from "./support/clock";
import { fakeProvider } from "./support/fake-provider";
import { createCohort, createCourse, createTenant, createUser, enrol, type TestUser } from "./support/fixtures";
import { someoneWaits } from "./support/overlap";
import { actAs, runAs } from "./support/session";

/** A cohort closes for sale, moves and is cancelled (issue #165, package 1). */

const REASON = "The instructor is ill for some weeks.";
const mail = vi.mocked(sendEmail);
beforeEach(() => {
  mail.mockReset();
  mail.mockResolvedValue({ id: "resend_1" });
});
afterEach(() => {
  vi.useRealTimers();
});

async function shop(opts: Parameters<typeof createCohort>[1] = {}) {
  const { tenant, owner } = await createTenant();
  const { course } = await createCourse(tenant.id);
  const cohort = await createCohort(course, opts);
  return { tenant, owner, course, cohort };
}
type Shop = Awaited<ReturnType<typeof shop>>;

const change = (cohort: { id: string }, data: { startsAt?: Date; enrollmentClosesAt?: Date }) =>
  db.cohort.update({ where: { id: cohort.id }, data });

/** Goes to the payment window with a seat. */
async function orderSeat(buyer: TestUser, cohort: { id: string }) {
  const { orderId } = await runAs(buyer, async () => {
    expect((await addToCart({ itemType: "COHORT_SEAT", cohortId: cohort.id }))?.serverError).toBeUndefined();
    const placed = await createCheckout({ billingStateCode: "29" });
    expect(placed?.serverError).toBeUndefined();
    return placed!.data!;
  });
  const { providerOrderRef } = await db.payment.findFirstOrThrow({ where: { orderId } });
  return { orderId, ref: providerOrderRef! };
}

/** Buys a seat and returns its order line. */
async function buySeat(buyer: TestUser, cohort: { id: string }) {
  const { orderId, ref } = await orderSeat(buyer, cohort);
  const confirmed = await runAs(buyer, () => confirmCheckout(fakeProvider.pay(ref)));
  expect(confirmed?.data?.status).toBe("confirmed");
  return db.orderItem.findFirstOrThrow({ where: { orderId, cohortId: cohort.id } });
}

async function pay(ref: string) {
  fakeProvider.pay(ref);
  const res = await deliverWebhook(fakeProvider.orderPaidEvent(ref), `evt_${ref}`);
  expect(res.status).toBe(200);
}

const coursePage = async ({ tenant, course }: Shop) =>
  textOf(
    await renderPage(
      CoursePage({ params: Promise.resolve({ tenantSlug: tenant.slug, courseSlug: course.slug }) }),
    ),
  );
const ordersPage = (buyer: TestUser) => runAs(buyer, async () => textOf(await renderPage(OrdersPage())));
const noticesOf = (user: TestUser, kindOfTitle: string) =>
  db.notification.findMany({ where: { userId: user.id, title: { startsWith: kindOfTitle } } });
const mailTo = (user: TestUser, subject: string) =>
  mail.mock.calls.map(([m]) => m).filter((m) => m.to === user.email && m.subject.startsWith(subject));

const cancel = ({ tenant, course, cohort }: Shop, who: TestUser) =>
  runAs(who, () =>
    cancelCohort({ tenantSlug: tenant.slug, courseId: course.id, cohortId: cohort.id, reason: REASON }),
  );
const save = (
  { tenant, course, cohort, owner }: Shop,
  data: { startsAt: Date; endsAt?: Date; enrollmentClosesAt?: Date },
) =>
  runAs(owner, () =>
    upsertCohort({
      tenantSlug: tenant.slug,
      courseId: course.id,
      cohortId: cohort.id,
      name: cohort.name,
      slug: cohort.slug,
      ...data,
    }),
  );
const dayFromToday = (days: number) => istDayStart(istDay(new Date()) + days);

describe("a cohort is for sale until its last day to join", () => {
  it.each([
    ["has started", { startsAt: inDays(-1) }, null],
    ["has started, although its last day is later", { startsAt: inDays(-1), enrollmentClosesAt: inDays(5) }, null],
    ["is past its last day to join", { enrollmentClosesAt: inDays(-1) }, "Enrolment has closed."],
  ])("and not when it %s", async (_, dates, onPage) => {
    const place = await shop();
    const [early, late] = [await createUser(), await createUser()];
    const seat = { itemType: "COHORT_SEAT" as const, cohortId: place.cohort.id };
    expect((await runAs(early, () => addToCart(seat)))?.serverError).toBeUndefined();
    actAs(null);
    expect(await coursePage(place)).toContain("Reserve seat");

    await change(place.cohort, dates);
    expect((await runAs(late, () => addToCart(seat)))?.serverError).toContain("has closed");
    expect((await runAs(early, () => createCheckout({ billingStateCode: "29" })))?.serverError).toContain("has closed");
    const waiting = await runAs(late, () => notifyMe({ productId: place.course.id, cohortId: place.cohort.id }));
    expect(waiting?.serverError).toMatch(/not offered/);
    actAs(null);
    const page = await coursePage(place);
    expect(page).not.toContain("Reserve seat");
    if (onPage) expect(page).toContain(onPage);
    else expect(page).not.toContain(place.cohort.name);
    expect(await db.order.count()).toBe(0);
  });

  it("also when it closes while the checkout waits for its last look", async () => {
    const { cohort } = await shop();
    const buyer = await createUser();
    await runAs(buyer, () => addToCart({ itemType: "COHORT_SEAT", cohortId: cohort.id }));
    let placed: ReturnType<typeof createCheckout> | undefined;
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "cohorts" WHERE "id" = ${cohort.id}::uuid FOR UPDATE`;
      placed = runAs(buyer, () => createCheckout({ billingStateCode: "29" }));
      await someoneWaits();
      await tx.cohort.update({ where: { id: cohort.id }, data: { startsAt: inDays(-1) } });
    });
    expect((await placed)?.serverError).toContain("has closed");
  });

  it("and a payment that began in time and arrives after the start is honoured, like any late one", async () => {
    const { cohort } = await shop();
    const buyer = await createUser();
    const { orderId, ref } = await orderSeat(buyer, cohort);
    await change(cohort, { startsAt: inDays(-1) });
    await db.order.update({ where: { id: orderId }, data: { expiresAt: inDays(-1) } });
    await pay(ref);
    expect((await db.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe("PAID");
    expect(await db.enrollment.count({ where: { userId: buyer.id, cohortId: cohort.id } })).toBe(1);
    expect(await db.refund.count()).toBe(0);
  });

  it("which the form checks", async () => {
    const place = await shop();
    const startsAt = dayFromToday(20);
    expect((await save(place, { startsAt, enrollmentClosesAt: dayFromToday(21) }))?.serverError).toContain("last day to join");
    expect((await save(place, { startsAt, endsAt: dayFromToday(19) }))?.serverError).toContain("can't end before");
    expect((await save(place, { startsAt: dayFromToday(0) }))?.serverError).toContain("in the future");
  });
});

describe("moving the start", () => {
  it("tells everybody in it once, by notice and email, and nobody when the day stays", async () => {
    const place = await shop();
    const [buyer, guest, stranger] = [await createUser(), await createUser(), await createUser()];
    await buySeat(buyer, place.cohort);
    await enrol(guest, place.course.id, { cohortId: place.cohort.id });
    expect((await save(place, { startsAt: place.cohort.startsAt }))?.serverError).toBeUndefined();
    expect(await db.cohortMove.count()).toBe(0);

    const startsAt = dayFromToday(45);
    expect((await save(place, { startsAt }))?.serverError).toBeUndefined();
    await sweepReminders();
    await sweepReminders();
    // The day after, nobody who was written to is written to again.
    await sweepReminders(inDays(1.1));
    for (const [user, words] of [[buyer, "ask for a full refund"], [guest, "keep your seat"]] as const) {
      const [notice, ...more] = await noticesOf(user, "New start");
      expect(more).toEqual([]);
      const [email, ...others] = mailTo(user, "New start");
      expect(others).toEqual([]);
      for (const text of [notice!.body, email!.text]) {
        expect(text).toContain(formatIstDate(startsAt));
        expect(text).toContain(formatIstDate(place.cohort.startsAt));
        expect(text).toContain(words);
      }
    }
    expect(await noticesOf(stranger, "New start")).toEqual([]);
  });

  it("opens the refund until the new start for who ordered before, and not for who ordered after", async () => {
    const place = await shop();
    const [before, after] = [await createUser(), await createUser()];
    const old = await buySeat(before, place.cohort);
    const closeWindow = (id: string) =>
      db.orderItem.update({ where: { id }, data: { refundableUntil: inDays(-1) } });
    await closeWindow(old.id);
    const ask = (who: TestUser, orderItemId: string) => runAs(who, () => requestRefund({ orderItemId }));
    expect((await ask(before, old.id))?.serverError).toContain("window");
    expect(await ordersPage(before)).toContain("The refund window for this item has closed.");

    const startsAt = dayFromToday(45);
    await save(place, { startsAt });
    const late = await buySeat(after, place.cohort);
    await closeWindow(late.id);
    expect((await ask(after, late.id))?.serverError).toContain("window");
    const page = await ordersPage(before);
    expect(page).toContain(`Refundable until ${formatIstDate(dayFromToday(44))}, 11:59 pm IST`);
    expect(page).toContain("Request refund");
    expect((await ask(before, old.id))?.serverError).toBeUndefined();
    const refund = await db.refund.findFirstOrThrow({ where: { orderItemId: old.id } });
    expect(refund.note).toContain("moved");
    actAs(await createUser({ role: "ADMIN" }));
    const decided = await decideRefund({ refundId: refund.id, decision: "APPROVED" });
    expect(decided?.data?.status).toBe("processed");
  });

  it("to an earlier day leaves the buyer the window they were sold, also after the new start", async () => {
    const place = await shop();
    const buyer = await createUser();
    const item = await buySeat(buyer, place.cohort);
    expect((await save(place, { startsAt: dayFromToday(1) }))?.serverError).toBeUndefined();
    await sweepReminders();

    const until = formatIstDateTime(item.refundableUntil!);
    const [notice] = await noticesOf(buyer, "New start");
    const [email] = mailTo(buyer, "New start");
    for (const text of [notice!.body, email!.text, await ordersPage(buyer)]) expect(text).toContain(until);

    // The cohort has begun by the time they ask, and staff decide later still.
    vi.useFakeTimers({ toFake: ["Date"], now: inDays(10) });
    expect((await runAs(buyer, () => requestRefund({ orderItemId: item.id })))?.serverError).toBeUndefined();
    vi.useRealTimers();
    const refund = await db.refund.findFirstOrThrow({ where: { orderItemId: item.id } });
    expect(refund.amountMinor).toBe(item.totalMinor);
    actAs(await createUser({ role: "ADMIN" }));
    expect((await decideRefund({ refundId: refund.id, decision: "APPROVED" }))?.data?.status).toBe("processed");
  });

  it("leaves at least 7 days to ask, also when the window was closed, and a second move takes nothing back", async () => {
    const place = await shop();
    const buyer = await createUser();
    const item = await buySeat(buyer, place.cohort);
    await db.orderItem.update({ where: { id: item.id }, data: { refundableUntil: inDays(-1) } });
    await save(place, { startsAt: dayFromToday(2) });
    const move = await db.cohortMove.findFirstOrThrow();
    const sevenDays = new Date(move.createdAt.getTime() + 7 * 86_400_000);
    expect(await ordersPage(buyer)).toContain(`Refundable until ${formatIstDateTime(sevenDays)}`);

    await save(place, { startsAt: dayFromToday(40) });
    await save(place, { startsAt: dayFromToday(1) });
    expect(await ordersPage(buyer)).toContain(`Refundable until ${formatIstDate(dayFromToday(39))}, 11:59 pm IST`);
    const after = await runAs(buyer, () => {
      vi.useFakeTimers({ toFake: ["Date"], now: dayFromToday(41) });
      return requestRefund({ orderItemId: item.id });
    });
    expect(after?.serverError).toContain("window");
  });

  it("is told with the payment to who ordered before it and paid after, and by nothing else", async () => {
    const place = await shop();
    const buyer = await createUser();
    const { ref } = await orderSeat(buyer, place.cohort);
    const startsAt = dayFromToday(45);
    await save(place, { startsAt });
    await pay(ref);
    await sweepReminders();
    expect(await noticesOf(buyer, "New start")).toEqual([]);
    expect(mailTo(buyer, "New start")).toEqual([]);
    const [notice, ...more] = await noticesOf(buyer, "Purchase confirmed");
    expect(more).toEqual([]);
    const [receipt, ...others] = mailTo(buyer, "Receipt");
    expect(others).toEqual([]);
    for (const text of [notice!.body, receipt!.text]) {
      expect(text).toContain("was moved after you had ordered it");
      expect(text).toContain(formatIstDate(place.cohort.startsAt));
      expect(text).toContain(formatIstDate(startsAt));
      expect(text).toContain(`until ${formatIstDate(dayFromToday(44))}, 11:59 pm IST`);
    }
  });

  it("is told exactly once when the payment arrives at the same moment", async () => {
    const place = await shop();
    const buyer = await createUser();
    const { ref } = await orderSeat(buyer, place.cohort);
    await Promise.all([pay(ref), save(place, { startsAt: dayFromToday(45) })]);
    await sweepReminders();
    const told = (texts: string[]) => texts.filter((text) => text.includes(formatIstDate(dayFromToday(45)))).length;
    const notices = await db.notification.findMany({ where: { userId: buyer.id } });
    expect(told(notices.map((n) => `${n.title} ${n.body}`))).toBe(1);
    expect(told(mail.mock.calls.map(([m]) => m).filter((m) => m.to === buyer.email).map((m) => m.text))).toBe(1);
  });

  it("says nothing with the payment when nothing was moved, or it was moved back", async () => {
    const place = await shop();
    const [plain, back] = [await createUser(), await createUser()];
    await buySeat(plain, place.cohort);
    const { ref } = await orderSeat(back, place.cohort);
    await save(place, { startsAt: dayFromToday(45) });
    await save(place, { startsAt: istDayStart(istDay(place.cohort.startsAt)) });
    await pay(ref);
    for (const user of [plain, back]) {
      expect((await noticesOf(user, "Purchase confirmed"))[0]!.body).not.toContain("moved");
      expect(mailTo(user, "Receipt")[0]!.text).not.toContain("was moved after");
    }
  });

  it("is refused once it has started", async () => {
    const place = await shop();
    await change(place.cohort, { startsAt: inDays(-1) });
    expect((await save(place, { startsAt: dayFromToday(9) }))?.serverError).toContain("has started");
  });
});

describe("the refund date on the Orders page", () => {
  it("is the start of the cohort when that comes before the end of the window", async () => {
    const { cohort } = await shop();
    const buyer = await createUser();
    await change(cohort, { startsAt: dayFromToday(5) });
    const item = await buySeat(buyer, cohort);
    expect(item.refundableUntil!.getTime()).toBeGreaterThan(dayFromToday(5).getTime());
    expect(await ordersPage(buyer)).toContain(`Refundable until ${formatIstDate(dayFromToday(4))}, 11:59 pm IST`);

    await change(cohort, { startsAt: inDays(-1) });
    const page = await ordersPage(buyer);
    expect(page).toContain("Cohort seats aren't refundable after the cohort starts.");
    expect(page).not.toContain("Request refund");
  });
});

describe("cancelling", () => {
  it("is for the studio's owner or admin and for staff, not for an instructor or another studio", async () => {
    const place = await shop();
    const instructor = await createUser();
    await db.membership.create({
      data: { organizationId: place.tenant.id, userId: instructor.id, role: "ORG_INSTRUCTOR" },
    });
    expect((await cancel(place, instructor))?.serverError).toContain("permission");
    const other = await shop();
    const foreign = await cancel({ ...place, tenant: other.tenant }, other.owner);
    expect(foreign?.serverError).toBe("Cohort not found.");
    expect((await db.cohort.findUniqueOrThrow({ where: { id: place.cohort.id } })).status).toBe("OPEN");
    expect((await cancel(place, await createUser({ role: "ADMIN" })))?.data).toEqual({ ok: true });
  });

  it("ends the sale, tells everybody once and asks for each buyer's money once, however often it runs", async () => {
    const place = await shop();
    const { cohort, course, tenant, owner } = place;
    const [buyer, guest, staff] = [await createUser(), await createUser(), await createUser({ role: "ADMIN" })];
    const item = await buySeat(buyer, cohort);
    await enrol(guest, course.id, { cohortId: cohort.id });
    // Neither a closed window nor completed lessons stand in the way.
    await db.orderItem.update({ where: { id: item.id }, data: { refundableUntil: inDays(-1) } });
    const { id: enrollmentId } = await db.enrollment.findFirstOrThrow({ where: { userId: buyer.id } });
    const { id: lessonId } = await db.lesson.findFirstOrThrow({ where: { courseId: course.id } });
    await db.lessonProgress.create({
      data: { enrollmentId, lessonId, status: "COMPLETED", completedAt: new Date() },
    });
    const plan = () =>
      runAs(owner, () =>
        scheduleLiveSession({
          tenantSlug: tenant.slug,
          cohortId: cohort.id,
          title: "Indexes",
          scheduledStartAt: inDays(31),
          durationMin: 60,
          joinUrl: "https://meet.google.com/abc-defg-hij",
        }),
      );
    expect((await plan())?.serverError).toBeUndefined();

    const done = await Promise.all([cancel(place, owner), cancel(place, owner)]);
    expect(done.map((r) => r?.data)).toEqual([{ ok: true }, { ok: true }]);
    await Promise.all([requestCohortRefunds(), requestCohortRefunds()]);

    expect(await db.liveSession.count({ where: { cohortId: cohort.id, status: "SCHEDULED" } })).toBe(0);
    expect((await plan())?.serverError).toContain("was cancelled");
    expect((await save(place, { startsAt: dayFromToday(50) }))?.serverError).toContain("was cancelled");
    actAs(null);
    expect(await coursePage(place)).not.toContain(cohort.name);
    expect((await desiredChats({ cohortId: cohort.id })).every((chat) => !chat.open)).toBe(true);

    const [refund, ...more] = await db.refund.findMany();
    expect(more).toEqual([]);
    expect(refund).toMatchObject({
      orderItemId: item.id,
      amountMinor: item.totalMinor,
      reason: "COHORT_CANCELLED",
      status: "REQUESTED",
    });
    for (const [user, words] of [[buyer, "get back everything you paid"], [guest, "nothing to refund"]] as const) {
      const [notice, ...others] = await noticesOf(user, "Cancelled: ");
      expect(others).toEqual([]);
      expect(notice!.body).toContain(REASON);
      expect(notice!.body).toContain(words);
      expect(await noticesOf(user, "Live class cancelled")).toEqual([]);
    }
    expect(await noticesOf(staff, "A cohort was cancelled")).toHaveLength(1);

    actAs(staff);
    expect((await decideRefund({ refundId: refund!.id, decision: "APPROVED" }))?.data?.status).toBe("processed");
    // The refund was quicker than the email, and the buyer is written to all the same.
    await sweepReminders();
    await sweepReminders();
    for (const user of [buyer, guest]) expect(mailTo(user, "Cancelled: ")).toHaveLength(1);
    const access = (user: TestUser) =>
      db.enrollmentGrant.count({ where: { enrollment: { userId: user.id }, revokedAt: null } });
    expect([await access(buyer), await access(guest)]).toEqual([0, 1]);
    expect(await requestCohortRefunds()).toEqual({ refundsRequested: 0 });
  });

  /** The buyer completes the course and gets its certificate. */
  async function finish(buyer: TestUser, { course }: Shop) {
    const enrollment = await db.enrollment.findFirstOrThrow({ where: { userId: buyer.id, courseId: course.id } });
    await db.enrollment.update({ where: { id: enrollment.id }, data: { completedAt: new Date() } });
    const { id } = await db.credential.create({
      data: {
        userId: buyer.id,
        kind: "COURSE",
        courseId: course.id,
        enrollmentId: enrollment.id,
        verificationCode: `CODE-${buyer.id}`,
        holderName: buyer.name,
        title: course.title,
        issuerName: "I",
      },
    });
    return async () => (await db.credential.findUniqueOrThrow({ where: { id } })).revokedAt === null;
  }

  it("leaves who has finished the course their certificate, and the choice to have the money instead", async () => {
    const place = await shop();
    const [done, other, staff] = [await createUser(), await createUser(), await createUser({ role: "ADMIN" })];
    const [seat, open] = [await buySeat(done, place.cohort), await buySeat(other, place.cohort)];
    const isValid = await finish(done, place);
    expect((await cancel(place, place.owner))?.data).toEqual({ ok: true });
    await requestCohortRefunds();
    expect((await db.refund.findMany()).map((r) => r.orderItemId)).toEqual([open.id]);
    await sweepReminders();
    const [notice] = await noticesOf(done, "Cancelled: ");
    const [email] = mailTo(done, "Cancelled: ");
    for (const text of [notice!.body, email!.text, await ordersPage(done)]) {
      expect(text).toContain("you keep it and your certificate");
      expect(text).toContain("Your access and your certificate then end");
    }
    expect((await noticesOf(other, "Cancelled: "))[0]!.body).toContain("You don't have to ask");

    expect((await runAs(done, () => requestRefund({ orderItemId: seat.id })))?.serverError).toBeUndefined();
    const chosen = await db.refund.findFirstOrThrow({ where: { orderItemId: seat.id } });
    expect(chosen).toMatchObject({ amountMinor: seat.totalMinor, requestedById: done.id, status: "REQUESTED" });
    expect(await isValid()).toBe(true);
    actAs(staff);
    expect((await decideRefund({ refundId: chosen.id, decision: "APPROVED" }))?.data?.status).toBe("processed");
    expect(await isValid()).toBe(false);
    await sweepReminders();
    expect(mailTo(done, "Your refund: ")[0]!.text).toContain("Your certificate for it ended with the refund");
  });

  it("works when everybody has finished, and then there is nothing for staff", async () => {
    const place = await shop();
    const [done, staff] = [await createUser(), await createUser({ role: "ADMIN" })];
    await buySeat(done, place.cohort);
    const isValid = await finish(done, place);
    expect((await cancel(place, place.owner))?.data).toEqual({ ok: true });
    expect((await db.cohort.findUniqueOrThrow({ where: { id: place.cohort.id } })).status).toBe("CANCELLED");
    expect(await db.refund.count()).toBe(0);
    expect(await noticesOf(staff, "A cohort was cancelled")).toEqual([]);
    expect(await isValid()).toBe(true);
  });

  it("does not send our own request once its buyer has finished meanwhile, but asks them", async () => {
    const place = await shop();
    const [buyer, staff] = [await createUser(), await createUser({ role: "ADMIN" })];
    const seat = await buySeat(buyer, place.cohort);
    await cancel(place, place.owner);
    const ours = await db.refund.findFirstOrThrow({ where: { orderItemId: seat.id } });
    const isValid = await finish(buyer, place);
    const approve = (refundId: string) => runAs(staff, () => decideRefund({ refundId, decision: "APPROVED" }));
    expect((await approve(ours.id))?.data?.status).toBe("left-to-buyer");
    expect((await approve(ours.id))?.serverError).toContain("already decided");
    expect(fakeProvider.refundCalls).toBe(0);
    expect(await isValid()).toBe(true);
    expect(await requestCohortRefunds()).toEqual({ refundsRequested: 0 });
    expect(await noticesOf(buyer, "Your refund is your choice")).toHaveLength(1);
    await sweepReminders();
    await sweepReminders();
    expect(mailTo(buyer, "Your refund is your choice")).toHaveLength(1);
    const page = await ordersPage(buyer);
    expect(page).toContain("you keep it and your certificate");
    expect(page).not.toContain("refund refused");

    expect((await runAs(buyer, () => requestRefund({ orderItemId: seat.id })))?.serverError).toBeUndefined();
    const chosen = await db.refund.findFirstOrThrow({ where: { orderItemId: seat.id, status: "REQUESTED" } });
    expect((await approve(chosen.id))?.data?.status).toBe("processed");
    expect(await isValid()).toBe(false);
  });

  it("nor once it was approved, until the payment company has it", async () => {
    const place = await shop();
    const [buyer, sent] = [await createUser(), await createUser()];
    const seat = await buySeat(buyer, place.cohort);
    const sentSeat = await buySeat(sent, place.cohort);
    const staff = await createUser({ role: "ADMIN" });
    await cancel(place, place.owner);
    // Approved, and the site stopped before it could ask the payment company.
    await db.refund.updateMany({ data: { status: "PROCESSING", decidedById: staff.id, decidedAt: inDays(-1) } });
    const { id } = await db.refund.findFirstOrThrow({ where: { orderItemId: sentSeat.id } });
    const { providerPaymentRef } = await db.payment.findFirstOrThrow({ where: { orderId: sentSeat.orderId } });
    await fakeProvider.refund({ providerPaymentRef: providerPaymentRef!, amountMinor: sentSeat.totalMinor, refundId: id });
    const calls = fakeProvider.refundCalls;
    const isValid = await finish(buyer, place);
    const wasSent = await finish(sent, place);

    await sweepStuckRefunds();
    expect(fakeProvider.refundCalls).toBe(calls);
    expect(await isValid()).toBe(true);
    expect(await db.enrollmentGrant.count({ where: { orderItemId: seat.id, revokedAt: null } })).toBe(1);
    expect(await noticesOf(buyer, "Your refund is your choice")).toHaveLength(1);
    // The money of the other one had left, so it is recorded and asks nobody.
    expect((await db.refund.findUniqueOrThrow({ where: { id } })).status).toBe("PROCESSED");
    expect(await wasSent()).toBe(false);
    expect((await runAs(buyer, () => requestRefund({ orderItemId: seat.id })))?.serverError).toBeUndefined();
  });

  it("nor when it failed at the payment company and is tried again", async () => {
    const place = await shop();
    const [buyer, staff] = [await createUser(), await createUser({ role: "ADMIN" })];
    const seat = await buySeat(buyer, place.cohort);
    await cancel(place, place.owner);
    const ours = await db.refund.findFirstOrThrow({ where: { orderItemId: seat.id } });
    await db.refund.update({ where: { id: ours.id }, data: { status: "FAILED", failureReason: "No balance." } });
    const isValid = await finish(buyer, place);
    const again = await runAs(staff, () => settleFailedRefund({ refundId: ours.id, step: "RETRY" }));
    expect(again?.serverError).toContain("finished the course");
    expect(await isValid()).toBe(true);
    expect(await db.refund.count({ where: { status: "FAILED", failureClosedAt: null } })).toBe(0);
    expect(await noticesOf(buyer, "Your refund is your choice")).toHaveLength(1);
    expect((await runAs(buyer, () => requestRefund({ orderItemId: seat.id })))?.serverError).toBeUndefined();
  });

  it("tells of its classes only with the cohort's own notice, also of one that begins soon or was just moved", async () => {
    const place = await shop();
    const { cohort, tenant, owner } = place;
    const student = await createUser();
    await enrol(student, place.course.id, { cohortId: cohort.id });
    const planClass = (title: string, hours: number) =>
      db.liveSession.create({
        data: {
          organizationId: tenant.id,
          purpose: "COHORT_CLASS",
          courseId: place.course.id,
          cohortId: cohort.id,
          title,
          scheduledStartAt: inDays(hours / 24),
          scheduledEndAt: inDays((hours + 1) / 24),
          hostId: owner.id,
          joinUrl: "https://meet.google.com/abc-defg-hij",
        },
      });
    await planClass("Soon", 3);
    const moved = await planClass("Moved", 5);
    // The email about the move doesn't get through at first, so it still waits when the cohort is cancelled.
    mail.mockRejectedValueOnce(new Error("timed out"));
    const later = await runAs(owner, () =>
      rescheduleLiveSession({ tenantSlug: tenant.slug, liveSessionId: moved.id, scheduledStartAt: inDays(6 / 24) }),
    );
    expect(later?.serverError).toBeUndefined();
    await vi.waitFor(async () =>
      expect(await db.outboxEmail.count({ where: { kind: "class-change", attempts: 1 } })).toBe(1),
    );
    mail.mockClear();

    expect((await cancel(place, owner))?.data).toEqual({ ok: true });
    await sweepReminders();
    await sweepReminders(inDays(1 / 24));
    expect(mail.mock.calls.map(([m]) => m).filter((m) => m.to === student.email)).toMatchObject([
      { kind: "cohort-change", subject: expect.stringMatching(/^Cancelled: /) },
    ]);
    const told = await db.notification.findMany({ where: { userId: student.id }, orderBy: { createdAt: "asc" } });
    expect(told.map((n) => n.title.split(":")[0])).toEqual(["Live class moved", "Cancelled"]);
    expect(await db.outboxEmail.count({ where: { kind: "class-change" } })).toBe(1);
  });

  it("puts every buyer's refund on the list of staff, who hear of all of them once", async () => {
    const place = await shop();
    const buyers = [await createUser(), await createUser(), await createUser()];
    for (const buyer of buyers) await buySeat(buyer, place.cohort);
    const staff = await createUser({ role: "ADMIN" });
    await Promise.all([cancel(place, place.owner), cancel(place, place.owner)]);
    await requestCohortRefunds();
    const waiting = (await loadStaffWork()).filter((w) => w.count > 0);
    expect(waiting.map((w) => [w.key, w.count, w.href])).toEqual([["refunds", 3, "/admin/refunds"]]);
    const told = await db.notification.findMany({ where: { userId: staff.id } });
    expect(told.map((n) => n.title)).toEqual([expect.stringMatching(/^A cohort was cancelled/)]);
  });

  it("gives back what was paid for the seat after a coupon, and leaves the rest of the order", async () => {
    const place = await shop();
    const { course: other } = await createCourse(place.tenant.id);
    const buyer = await createUser();
    await db.coupon.create({
      data: { code: "HALF", name: "Half", discountType: "PERCENT", percentBps: 5_000 },
    });
    actAs(buyer);
    await addToCart({ itemType: "COHORT_SEAT", cohortId: place.cohort.id });
    await addToCart({ itemType: "COURSE", courseId: other.id });
    const placed = await createCheckout({ billingStateCode: "29", couponCode: "HALF" });
    expect(placed?.serverError).toBeUndefined();
    const { orderId } = placed!.data!;
    const { providerOrderRef } = await db.payment.findFirstOrThrow({ where: { orderId } });
    await pay(providerOrderRef!);
    await cancel(place, place.owner);
    const seat = await db.orderItem.findFirstOrThrow({ where: { orderId, cohortId: place.cohort.id } });
    expect(seat.totalMinor).toBeLessThan(seat.unitAmountMinor);
    expect(await db.refund.findMany({ select: { orderItemId: true, amountMinor: true } })).toEqual([
      { orderItemId: seat.id, amountMinor: seat.totalMinor },
    ]);
  });

  it("does not ask again after staff refused, lets a buyer's own request stand, and waits for the bank", async () => {
    const place = await shop();
    const [refused, asked, disputed] = [await createUser(), await createUser(), await createUser()];
    const items: Array<{ id: string; orderId: string }> = [];
    for (const user of [refused, asked, disputed]) items.push(await buySeat(user, place.cohort));
    expect((await runAs(asked, () => requestRefund({ orderItemId: items[1]!.id })))?.serverError).toBeUndefined();
    const payment = await db.payment.findFirstOrThrow({ where: { orderId: items[2]!.orderId } });
    const dispute = await db.paymentDispute.create({
      data: {
        mode: "TEST",
        providerDisputeRef: "disp_1",
        providerPaymentRef: payment.providerPaymentRef!,
        paymentId: payment.id,
        status: "OPEN",
        amountMinor: payment.amountMinor,
        lastEventAt: new Date(),
      },
    });
    await cancel(place, place.owner);
    const askedFor = async () =>
      (await db.refund.findMany({ orderBy: { createdAt: "asc" } })).map((r) => r.orderItemId).sort();
    expect(await askedFor()).toEqual([items[0]!.id, items[1]!.id].sort());

    actAs(await createUser({ role: "ADMIN" }));
    const first = await db.refund.findFirstOrThrow({ where: { orderItemId: items[0]!.id } });
    await decideRefund({ refundId: first.id, decision: "REJECTED", reason: "The bank has returned the money already." });
    await sweepReminders();
    const [email, ...others] = mailTo(refused, "Your refund was refused");
    expect(others).toEqual([]);
    expect(email!.text).toContain("Why: The bank has returned the money already.");
    expect(email!.text).not.toContain("You keep");
    const page = await ordersPage(refused);
    expect(page).toContain("refund refused");
    expect(page).not.toContain("You get back everything");
    await db.paymentDispute.update({
      where: { id: dispute.id },
      data: { status: "WON", decidedAt: new Date() },
    });
    expect(await requestCohortRefunds()).toEqual({ refundsRequested: 1 });
    expect(await askedFor()).toEqual(items.map((i) => i.id).sort());
  });

  it("returns a payment that arrives after it, also when both happen at the same moment", async () => {
    const place = await shop();
    const [late, close] = [await createUser(), await createUser()];
    const [first, second] = [await orderSeat(late, place.cohort), await orderSeat(close, place.cohort)];
    let arriving: Promise<void> | undefined;
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "cohorts" WHERE "id" = ${place.cohort.id}::uuid FOR UPDATE`;
      arriving = pay(second.ref);
      await someoneWaits();
      await tx.cohort.update({
        where: { id: place.cohort.id },
        data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: REASON },
      });
    });
    await arriving;
    await pay(first.ref);
    expect(await db.enrollment.count({ where: { cohortId: place.cohort.id } })).toBe(0);
    const refunds = await db.refund.findMany();
    expect(refunds).toHaveLength(2);
    expect(refunds.every((r) => r.kind === "ORDER" && r.orderItemId === null)).toBe(true);
    const [notice] = await noticesOf(late, "We're returning a payment");
    expect(notice!.body).toContain("was cancelled before your payment arrived");
  });

  it("is refused when the cohort is over, and the database keeps a cancelled one closed", async () => {
    const place = await shop();
    await db.cohort.update({
      where: { id: place.cohort.id },
      data: { startsAt: inDays(-9), endsAt: inDays(-1) },
    });
    expect((await cancel(place, place.owner))?.serverError).toContain("is over");
    const other = await shop();
    await cancel(other, other.owner);
    await expect(
      db.cohort.update({ where: { id: other.cohort.id }, data: { status: "OPEN" } }),
    ).rejects.toThrow();
  });
});

describe("the seller of a seat is paid", () => {
  /** What could be paid out so many days from now. The whole balance stays the same. */
  async function payable({ tenant }: Shop, day: number) {
    const account = await db.ledgerAccount.findFirstOrThrow({
      where: { organizationId: tenant.id, kind: "EARNINGS_PAYABLE" },
    });
    const { balanceMinor, eligibleMinor, waitingMinor } = (await payoutPositions(db, [account.id], inDays(day))).get(
      account.id,
    )!;
    expect(eligibleMinor + waitingMinor).toBe(balanceMinor);
    return eligibleMinor;
  }

  it("only once its cohort has started and its buyer can't ask for a refund any more", async () => {
    const place = await shop();
    await change(place.cohort, { startsAt: dayFromToday(60) });
    const seat = await buySeat(await createUser(), place.cohort);
    const earned = seat.sellerEarningsMinor!;
    expect(await payable(place, 46)).toBe(0n);
    expect(await payable(place, 61)).toBe(earned);

    // Moved: later it waits longer. The refund of who ordered before then runs to the latest start.
    await save(place, { startsAt: dayFromToday(90) });
    expect(await payable(place, 61)).toBe(0n);
    await save(place, { startsAt: dayFromToday(50) });
    expect(await payable(place, 61)).toBe(0n);
    expect(await payable(place, 91)).toBe(earned);
  });

  it("and a prepared payout with a seat that waits again says not to send it, and promises nothing", async () => {
    const place = await shop();
    await change(place.cohort, { startsAt: dayFromToday(40) });
    await buySeat(await createUser(), place.cohort);
    const staff = await createUser({ role: "ADMIN" });
    const account = await db.ledgerAccount.findFirstOrThrow({
      where: { organizationId: place.tenant.id, kind: "EARNINGS_PAYABLE" },
    });
    await staffOn(inDays(46), staff);
    expect((await preparePayout({ ledgerAccountId: account.id }))?.serverError).toBeUndefined();
    const page = async () => textOf(await renderPage(AdminPayoutsPage()));
    expect(await page()).not.toContain("cancel this payout and prepare it again");
    await db.cohort.update({
      where: { id: place.cohort.id },
      data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: REASON },
    });
    const warned = await page();
    expect(warned).toContain("cancel this payout and prepare it again");
    expect(warned).toContain("takes back what really goes back to the buyer");
  });

  it("not for a cancelled cohort before the refund is settled", async () => {
    const place = await shop();
    const seat = await buySeat(await createUser(), place.cohort);
    const earned = seat.sellerEarningsMinor!;
    await cancel(place, place.owner);
    expect(await payable(place, 100)).toBe(0n);
    // Also while nobody has asked for the money yet.
    const refund = await db.refund.findFirstOrThrow();
    await db.refund.delete({ where: { id: refund.id } });
    expect(await payable(place, 100)).toBe(0n);
    await requestCohortRefunds();
    const { id: refundId } = await db.refund.findFirstOrThrow();
    actAs(await createUser({ role: "ADMIN" }));
    await decideRefund({ refundId, decision: "REJECTED", reason: "The bank has returned the money already." });
    expect(await payable(place, 44)).toBe(0n);
    expect(await payable(place, 46)).toBe(earned);
  });

  it("nothing for one that was given back, and for a finished buyer's 45 days after the cancelling", async () => {
    const place = await shop();
    const [back, done] = [await createUser(), await createUser()];
    await buySeat(back, place.cohort);
    const seat = await buySeat(done, place.cohort);
    await db.enrollment.updateMany({ where: { userId: done.id }, data: { completedAt: new Date() } });
    await cancel(place, place.owner);
    const { id: refundId } = await db.refund.findFirstOrThrow();
    actAs(await createUser({ role: "ADMIN" }));
    expect((await decideRefund({ refundId, decision: "APPROVED" }))?.data?.status).toBe("processed");
    await db.cohort.update({ where: { id: place.cohort.id }, data: { cancelledAt: inDays(10) } });
    expect(await payable(place, 50)).toBe(0n);
    expect(await payable(place, 56)).toBe(seat.sellerEarningsMinor!);
  });
});
