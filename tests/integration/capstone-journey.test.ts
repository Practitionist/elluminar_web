import { afterEach, expect, it, vi } from "vitest";

// The environment is read when it is first imported. Same value as JOURNEY_CRON_SECRET.
vi.hoisted(() => {
  process.env.CRON_SECRET = "rehearsal-cron-secret";
});
// These projects are not on sale yet (LIVE_DEFENSE_AVAILABLE). This rehearsal shows what happens once they are.
vi.mock("@/lib/commerce/project-availability", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/commerce/project-availability")>();
  return {
    ...actual,
    LIVE_DEFENSE_AVAILABLE: true,
    isProjectComingSoon: (project: Parameters<typeof actual.isProjectComingSoon>[0]) =>
      actual.isProjectComingSoon(project, true),
  };
});

import { addToCart } from "@/actions/cart";
import { createCheckout } from "@/actions/checkout";
import { planDefense, recordDefense, reportDefense } from "@/actions/defense";
import { recordKickoffOutcome } from "@/actions/kickoff";
import { finalizeProjectRun } from "@/actions/project-work";
import JoinDefensePage from "@/app/join/defense/[id]/page";
import { db } from "@/lib/db";

import { deliverWebhook } from "./support/checkout";
import { fakeProvider } from "./support/fake-provider";
import { scoreAll, TEST_FEES, TEST_SETTINGS, type TestUser, workShown } from "./support/fixtures";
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
  review,
  type Shop,
  startJourney,
} from "./support/journey";
import { actAs } from "./support/session";

/**
 * Two people buy a Capstone and get their certificate. The mentor misses the first defense of one, and the other does not
 * pass the first and repeats it.
 */

const PRICE = 118_000n;

afterEach(endJourney);

async function buy(buyer: TestUser, shop: Shop) {
  await does(buyer, "put the Capstone in the cart", () => addToCart({ itemType: "PROJECT", projectId: shop.projectId }));
  const { orderId } = await does(buyer, "go to the checkout", () =>
    createCheckout({ billingStateCode: TEST_SETTINGS.sellerStateCode }),
  );
  const { providerOrderRef } = await db.payment.findFirstOrThrow({ where: { orderId } });
  fakeProvider.pay(providerOrderRef!);
  expect((await deliverWebhook(fakeProvider.orderPaidEvent(providerOrderRef!), `evt_${orderId}`)).status).toBe(200);
  const run = await db.projectRun.findFirstOrThrow({ where: { orderItem: { orderId } } });
  return { buyer, runId: run.id };
}

it("a Capstone from the purchase to the certificate", { timeout: JOURNEY_TIMEOUT_MS }, async () => {
  startJourney();
  const staff = await hireStaff();
  const shop = await openShop({ tier: "CAPSTONE" });
  const mentor = await hireMentor(staff, "Tanvi Mentor", "tanvi@mentors.test");
  const meera = await buy(await join("Meera Missed", "meera@example.test"), shop);
  const farid = await buy(await join("Farid Repeats", "farid@example.test"), shop);
  const both = [meera, farid];

  // ── The kickoff and the work ─────────────────────────────────────
  await liveUntil(2);
  for (const { runId } of both) await assignMentor(staff, runId, mentor, dayAt(4, 11), MEETING_LINK);
  await liveUntil(4, 17);
  for (const { runId } of both) {
    await does(mentor.user, "report the kickoff", () => recordKickoffOutcome({ projectRunId: runId, outcome: "HELD" }));
  }
  const plan = ({ runId }: { runId: string }, startsAt: Date) => () =>
    planDefense({ projectRunId: runId, startsAt, joinUrl: MEETING_LINK });
  await liveUntil(5);
  expect(await isRefused(mentor.user, "a defense before the work is in", plan(meera, dayAt(8, 11)))).toContain(
    "handed in every step",
  );
  for (const { buyer, runId } of both) {
    await handIn(buyer, runId, shop.reviewedStepId);
    await handIn(buyer, runId, shop.selfCheckStepId);
  }
  await liveUntil(6);
  for (const { runId } of both) await review(mentor, runId, "APPROVED");

  // ── No final marking before the defense, neither way ─────────────
  const mark = async (runId: string, decision: "PASS" | "FAIL") => {
    const scores = await scoreAll(runId, 80);
    const stepSubmissionIds = await workShown(runId);
    return () =>
      finalizeProjectRun({
        projectRunId: runId,
        decision,
        summary: "Marked the handed-in work against every criterion of the guide.",
        scores,
        stepSubmissionIds,
      });
  };
  for (const decision of ["PASS", "FAIL"] as const) {
    expect(await isRefused(mentor.user, `a ${decision} before the defense`, await mark(meera.runId, decision))).toContain(
      "live defense",
    );
  }
  for (const person of both) await does(mentor.user, "plan the defense", plan(person, dayAt(8, 11)));
  const callOf = async (runId: string) =>
    (await db.liveSession.findFirstOrThrow({ where: { projectRunId: runId, purpose: "DEFENSE", outcome: null } })).id;
  const dueDate = async (runId: string) => (await db.projectRun.findUniqueOrThrow({ where: { id: runId } })).dueAt!;

  // ── Day 8: one defense is missed by the mentor, the other is not passed ──
  await liveUntil(8, 11, 20);
  for (const { buyer } of both) {
    expect(mailTo(buyer.email).filter((m) => m.subject.startsWith("Live defense at"))).toHaveLength(1);
  }
  actAs(farid.buyer);
  await expect(JoinDefensePage({ params: Promise.resolve({ id: farid.runId }) })).rejects.toThrow(
    `REDIRECT:${MEETING_LINK}`,
  );
  const missedCall = await callOf(meera.runId);
  await does(meera.buyer, "report that the mentor did not come", () =>
    reportDefense({ projectRunId: meera.runId, callId: missedCall, outcome: "MENTOR_ABSENT" }),
  );
  const dueBefore = await dueDate(meera.runId);
  await does(mentor.user, "plan the missed one again", plan(meera, dayAt(10, 11)));
  // From the 8th to the 10th.
  expect((await dueDate(meera.runId)).getTime() - dueBefore.getTime()).toBe(2 * 86_400_000);

  const decide = async (runId: string, decision: "PASS" | "FAIL") => {
    const callId = await callOf(runId);
    await does(mentor.user, `record ${decision} for the defense`, () =>
      recordDefense({
        projectRunId: runId,
        callId,
        decision,
        summary: decision === "PASS" ? "Explained every choice with the code open." : "Could not say why the limiter works.",
        minutesSpent: 45,
      }),
    );
  };
  await decide(farid.runId, "FAIL");
  expect(await isRefused(mentor.user, "a FAIL while the repeat is open", await mark(farid.runId, "FAIL"))).toContain(
    "live defense",
  );
  // A checkpoint for each, and one defense. The missed one pays nothing.
  expect(await checkBooks("the first defenses")).toEqual({ captured: 2n * PRICE, refunded: 0n, fees: 3 });
  await does(mentor.user, "plan the repeat", plan(farid, dayAt(10, 13)));

  // ── Day 10: both pass, and the work stays as it was defended ─────
  await liveUntil(10, 14);
  await decide(meera.runId, "PASS");
  await decide(farid.runId, "PASS");

  // ── The final marking and the certificates ───────────────────────
  await liveUntil(11);
  for (const { buyer, runId } of both) {
    await giveFinalMarking(mentor, runId, "PASS", 80);
    expect(await db.credential.count({ where: { userId: buyer.id, projectRunId: runId } })).toBe(1);
  }
  expect(await checkBooks("at the end")).toEqual({ captured: 2n * PRICE, refunded: 0n, fees: 7 });
  const defenseFees = await db.ledgerEntry.aggregate({
    where: { direction: "CREDIT", transaction: { projectReview: { kind: "DEFENSE" } } },
    _sum: { amountMinor: true },
  });
  expect(defenseFees._sum.amountMinor).toBe(3n * TEST_FEES.defenseFeeMinor);
  const outcomes = async (runId: string) =>
    (
      await db.liveSession.findMany({
        where: { projectRunId: runId, purpose: "DEFENSE" },
        orderBy: { scheduledStartAt: "asc" },
      })
    ).map((call) => call.outcome);
  expect(await outcomes(meera.runId)).toEqual(["MENTOR_ABSENT", "HELD"]);
  expect(await outcomes(farid.runId)).toEqual(["HELD", "HELD"]);
});
