import { afterEach, expect, it, vi } from "vitest";

// The environment is read when it is first imported. Same value as JOURNEY_CRON_SECRET.
vi.hoisted(() => {
  process.env.CRON_SECRET = "rehearsal-cron-secret";
});

import { addToCart, previewCoupon, removeFromCart } from "@/actions/cart";
import { confirmCheckout, createCheckout } from "@/actions/checkout";
import { recordKickoffOutcome } from "@/actions/kickoff";
import { markLessonProgress } from "@/actions/learning";
import { createPlatformCoupon } from "@/actions/ops";
import { decideRefund, requestRefund } from "@/actions/refunds";
import VerifyCodePage from "@/app/(marketing)/verify/[code]/page";
import { COURSE_REFUND_TERMS, PROJECT_REFUND_TERMS } from "@/lib/commerce/refund-terms";
import { db } from "@/lib/db";
import { formatMoney } from "@/lib/money";

import { deliverWebhook } from "./support/checkout";
import { fakeProvider } from "./support/fake-provider";
import { TEST_SETTINGS, type TestUser } from "./support/fixtures";
import {
  assignMentor,
  checkBooks,
  dayAt,
  does,
  endJourney,
  giveFinalMarking,
  handIn,
  hireMentor,
  hireStaff,
  isRefused,
  join,
  JOURNEY_TIMEOUT_MS,
  liveUntil,
  mailTo,
  MEETING_LINK,
  openShop,
  PROJECT_TITLE,
  review,
  signUp,
  startJourney,
  type Shop,
} from "./support/journey";
import { renderPage, textOf } from "../support/render";
import { actAs } from "./support/session";

/**
 * One person from sign-up to a certificate that anyone can check, and four more who stop their project:
 * before it starts, after it, after the first review, and after a mentor did not come. The payment
 * company is the in-memory one, with real signatures. The company is registered for GST here, so the tax
 * is part of what has to add up; the college's journey is without it.
 */

const COURSE_PRICE = 118_000n;
const PROJECT_PRICE = 118_000n;
const HALF = 59_000n;

afterEach(endJourney);

type CheckoutInput = Parameters<typeof createCheckout>[0];

/** Goes to the checkout with what is in the cart, as far as the payment window. */
async function goToPay(buyer: TestUser, input: Omit<CheckoutInput, "freeItem"> = {}) {
  const checkout = await does(buyer, "go to the checkout", () =>
    createCheckout({ billingStateCode: TEST_SETTINGS.sellerStateCode, ...input }),
  );
  expect(checkout.status).toBe("payment");
  const { providerOrderRef } = await db.payment.findFirstOrThrow({
    where: { orderId: checkout.orderId },
  });
  return { orderId: checkout.orderId, providerOrderRef: providerOrderRef! };
}

/** Buys the project. The browser is closed after paying, so only the payment company tells us. */
async function buyProject(buyer: TestUser, shop: Shop) {
  await does(buyer, "put the project in the cart", () =>
    addToCart({ itemType: "PROJECT", projectId: shop.projectId }),
  );
  const { orderId, providerOrderRef } = await goToPay(buyer);
  fakeProvider.pay(providerOrderRef);
  const event = fakeProvider.orderPaidEvent(providerOrderRef);
  // It tells us twice.
  for (let i = 0; i < 2; i += 1) {
    expect((await deliverWebhook(event, `evt_paid_${orderId}`)).status).toBe(200);
  }
  const run = await db.projectInstance.findFirstOrThrow({ where: { orderItem: { orderId } } });
  return { buyer, orderId, runId: run.id, orderItemId: run.orderItemId! };
}
type Purchase = Awaited<ReturnType<typeof buyProject>>;

const ask = ({ orderItemId }: Purchase, expected?: bigint) => () =>
  requestRefund({ orderItemId, expectedMinor: expected?.toString() });

/** Asks for the money back, staff approve it, and the payment company says that it is done. */
async function getBack(staff: TestUser, purchase: Purchase, amountMinor: bigint) {
  await does(purchase.buyer, "ask for a refund", ask(purchase, amountMinor));
  const { id } = await db.refund.findFirstOrThrow({ where: { orderItemId: purchase.orderItemId } });
  const decided = await does(staff, "approve the refund", () =>
    decideRefund({ refundId: id, decision: "APPROVED" }),
  );
  expect(decided.status).toBe("processed");
  const refund = await db.refund.findUniqueOrThrow({ where: { id }, include: { payment: true } });
  expect(refund).toMatchObject({ status: "PROCESSED", amountMinor });
  const response = await deliverWebhook(
    {
      event: "refund.processed",
      payload: {
        refund: {
          entity: {
            id: refund.providerRefundRef,
            payment_id: refund.payment.providerPaymentRef,
            status: "processed",
            notes: { refundId: id },
          },
        },
      },
    },
    `evt_refund_${id}`,
  );
  expect(response.status).toBe(200);
  expect(await isRefused(purchase.buyer, "a second refund", ask(purchase))).toBeTruthy();
  const order = await db.order.findUniqueOrThrow({ where: { id: purchase.orderId } });
  const run = await db.projectInstance.findUniqueOrThrow({ where: { id: purchase.runId } });
  return { reason: refund.reason, order: order.status, run: run.status };
}

it("one person to a certificate, and four who stop", { timeout: JOURNEY_TIMEOUT_MS }, async () => {
  startJourney();
  const staff = await hireStaff();
  const shop = await openShop();
  const mentor = await hireMentor(staff, "Tanvi Mentor", "tanvi@mentors.test");

  // ── Signing up ───────────────────────────────────────────────────
  const child = await signUp("Too Young", "young@example.test", { isAdult: false, acceptTerms: true });
  expect(child).toEqual({ status: 400, user: null });
  expect(await db.user.count({ where: { email: "young@example.test" } })).toBe(0);
  const nila = await join("Nila Das", "nila.das@example.test");
  expect(await db.user.findUniqueOrThrow({ where: { id: nila.id } })).toMatchObject({
    emailVerified: true,
    adultConfirmedAt: expect.any(Date),
  });

  // ── A free course ────────────────────────────────────────────────
  const { freeCourse, course } = shop;
  const free = await does(nila, "enrol for free", () =>
    createCheckout({ freeItem: { courseId: freeCourse.id } }),
  );
  expect(free.status).toBe("enrolled");
  for (const lessonId of freeCourse.lessonIds) {
    await does(nila, "finish a lesson", () =>
      markLessonProgress({ courseId: freeCourse.id, lessonId, status: "COMPLETED" }),
    );
  }
  expect(await db.credential.count({ where: { userId: nila.id, kind: "COURSE" } })).toBe(1);
  expect(await checkBooks("a free course")).toEqual({ captured: 0n, refunded: 0n, fees: 0 });

  // ── A course with a coupon ───────────────────────────────────────
  await does(staff, "make a coupon", () =>
    createPlatformCoupon({ code: "WELCOME10", name: "Welcome", discountType: "PERCENT", percentOff: 10 }),
  );
  await does(nila, "put the course in the cart", () =>
    addToCart({ itemType: "COURSE", courseId: course.id }),
  );
  const discounted = (COURSE_PRICE * 9n) / 10n;
  const preview = await does(nila, "try the coupon", () => previewCoupon({ couponCode: "welcome10" }));
  expect(preview.total).toBe(formatMoney(discounted));
  const cart = await goToPay(nila, { couponCode: "welcome10" });
  const paid = fakeProvider.pay(cart.providerOrderRef);
  const confirmed = await does(nila, "come back from the payment window", () => confirmCheckout(paid));
  expect(confirmed.status).toBe("confirmed");
  // The message of the payment company arrives after the browser did.
  const late = await deliverWebhook(fakeProvider.orderPaidEvent(cart.providerOrderRef), "evt_course");
  expect(late.status).toBe(200);
  expect(await checkBooks("a course with a coupon")).toEqual({ captured: discounted, refunded: 0n, fees: 0 });
  expect(await db.enrollmentGrant.count({ where: { orderItem: { orderId: cart.orderId } } })).toBe(1);
  expect(mailTo(nila.email).at(-1)!.text).toContain(COURSE_REFUND_TERMS);
  expect(await isRefused(nila, "the same course again", () => goAgain(course.id))).toContain("already own");

  // ── Five people buy the project ──────────────────────────────────
  const [left] = await db.cartItem.findMany({ where: { cart: { userId: nila.id, status: "ACTIVE" } } });
  await does(nila, "take the course out of the cart", () => removeFromCart({ cartItemId: left!.id }));
  const main = await buyProject(nila, shop);
  const stops = {
    beforeStart: await buyProject(await join("Omar Early", "omar@example.test"), shop),
    afterStart: await buyProject(await join("Priti Half", "priti@example.test"), shop),
    afterReview: await buyProject(await join("Rohan Late", "rohan@example.test"), shop),
    mentorMissed: await buyProject(await join("Sana Waiting", "sana@example.test"), shop),
  };
  const receipt = mailTo(nila.email).at(-1)!.text!;
  expect(receipt).toContain(PROJECT_TITLE);
  expect(receipt).toContain(PROJECT_REFUND_TERMS);
  const sold = discounted + 5n * PROJECT_PRICE;
  expect(await checkBooks("five projects")).toEqual({ captured: sold, refunded: 0n, fees: 0 });

  await liveUntil(2);
  const everyone = [main, ...Object.values(stops)];
  for (const { runId } of everyone) await assignMentor(staff, runId, mentor, dayAt(4, 11), MEETING_LINK);

  // ── Before the start: everything back ────────────────────────────
  await liveUntil(3);
  expect(await getBack(staff, stops.beforeStart, PROJECT_PRICE)).toEqual({
    reason: "PRE_KICKOFF",
    order: "REFUNDED",
    run: "REFUNDED",
  });
  let refunded = PROJECT_PRICE;
  expect(await checkBooks("a stop before the start")).toEqual({ captured: sold, refunded, fees: 0 });

  // ── The kickoff: held for three, missed by the mentor once ───────
  await liveUntil(4, 17);
  const report = (purchase: Purchase, outcome: "HELD" | "MENTOR_ABSENT") =>
    does(mentor.user, `report the kickoff: ${outcome}`, () =>
      recordKickoffOutcome({ projectInstanceId: purchase.runId, outcome }),
    );
  for (const purchase of [main, stops.afterStart, stops.afterReview]) await report(purchase, "HELD");
  await report(stops.mentorMissed, "MENTOR_ABSENT");

  // The start has passed, but the mentor did not come: everything back all the same.
  expect(await getBack(staff, stops.mentorMissed, PROJECT_PRICE)).toEqual({
    reason: "MENTOR_MISSED_KICKOFF",
    order: "REFUNDED",
    run: "REFUNDED",
  });
  refunded += PROJECT_PRICE;
  expect(await checkBooks("a stop after a missed kickoff")).toEqual({ captured: sold, refunded, fees: 0 });

  // ── After the start: half back ───────────────────────────────────
  await liveUntil(5);
  expect(
    await isRefused(stops.afterStart.buyer, "everything after the start", ask(stops.afterStart, PROJECT_PRICE)),
  ).toContain("has changed");
  expect(await getBack(staff, stops.afterStart, HALF)).toEqual({
    reason: "STARTED_NOT_REVIEWED",
    order: "PARTIALLY_REFUNDED",
    run: "REFUNDED",
  });
  refunded += HALF;
  expect(await checkBooks("a stop after the start")).toEqual({ captured: sold, refunded, fees: 0 });

  // ── After the first review: nothing back ─────────────────────────
  for (const { buyer, runId } of [main, stops.afterReview]) {
    expect((await handIn(buyer, runId, shop.reviewedStepId)).inReview).toBe(true);
  }
  await liveUntil(6);
  for (const { runId } of [main, stops.afterReview]) await review(mentor, runId, "CHANGES_REQUESTED");
  expect(await isRefused(stops.afterReview.buyer, "money after the review", ask(stops.afterReview))).toContain(
    "first review",
  );
  expect(await checkBooks("two first reviews")).toEqual({ captured: sold, refunded, fees: 2 });

  // ── Nila goes on: changes, the final marking, and the certificate ─
  await liveUntil(7);
  expect((await handIn(nila, main.runId, shop.reviewedStepId)).inReview).toBe(false);
  await handIn(nila, main.runId, shop.selfCheckStepId);
  await liveUntil(8);
  await giveFinalMarking(mentor, main.runId, "PASS", 83);

  const credential = await db.credential.findFirstOrThrow({ where: { projectInstanceId: main.runId } });
  actAs(null);
  const page = textOf(
    await renderPage(
      VerifyCodePage({ params: Promise.resolve({ code: credential.verificationCode.toLowerCase() }) }),
    ),
  );
  for (const words of ["Valid credential", "Nila Das", PROJECT_TITLE, "Overall result 83%"]) {
    expect(page).toContain(words);
  }
  expect(page).not.toContain(nila.email);
  expect(page).not.toContain(mentor.user.name);

  // ── The project of the one who got nothing back stays open; the rest is settled ──
  await liveUntil(12);
  expect((await db.projectInstance.findUniqueOrThrow({ where: { id: stops.afterReview.runId } })).status).toBe(
    "CHANGES_REQUESTED",
  );
  expect(await checkBooks("at the end")).toEqual({
    captured: discounted + 5n * PROJECT_PRICE,
    refunded: 2n * PROJECT_PRICE + HALF,
    fees: 3,
  });
  expect(await db.webhookEvent.count({ where: { status: { not: "PROCESSED" } } })).toBe(0);
});

/** Puts a course in the cart and goes to the checkout. */
async function goAgain(courseId: string) {
  await addToCart({ itemType: "COURSE", courseId });
  return createCheckout({ billingStateCode: TEST_SETTINGS.sellerStateCode });
}
