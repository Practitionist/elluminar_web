import { afterEach, describe, expect, it, vi } from "vitest";

import { preparePayout, recordPayoutPaid, releasePayout } from "@/actions/payouts";
import { decideRefund, requestRefund } from "@/actions/refunds";
import MentorDashboardPage from "@/app/(mentor)/mentor/page";
import AdminPayoutsPage from "@/app/(admin)/admin/payouts/page";
import EarningsPage from "@/app/(studio)/studio/[tenantSlug]/earnings/page";
import { ensureLedgerAccount, ledgerAccountBalance, postLedgerTransaction } from "@/lib/commerce/ledger";
import { ledgerKeys, payoutRecipe } from "@/lib/commerce/ledger-recipes";
import { payoutPositions } from "@/lib/commerce/payout-eligibility";
import { db } from "@/lib/db";

import { renderPage, textOf } from "../support/render";
import { buy } from "./support/checkout";
import { inDays, staffOn } from "./support/clock";
import { databaseMessage } from "./support/database-error";
import { createCourse, createTenant, createUser, type TestUser } from "./support/fixtures";
import { actAs, runAs } from "./support/session";

/** A payout lists what it pays: every entry once, and exactly their sum. */

afterEach(() => {
  vi.useRealTimers();
});

const refused = (words: string | RegExp) => (err: unknown) =>
  new RegExp(words).test(databaseMessage(err));

/** Earnings that wait for nothing: an adjustment names no sale. */
async function earn(accountId: string, amountMinor: bigint, key: string) {
  const revenue = await db.$transaction((tx) =>
    ensureLedgerAccount(tx, { owner: "PLATFORM", kind: "PLATFORM_REVENUE" }),
  );
  const { entries } = await db.ledgerTransaction.create({
    data: {
      kind: "ADJUSTMENT",
      idempotencyKey: `test:${key}`,
      memo: key,
      entries: {
        create: [
          { accountId: revenue, direction: "DEBIT", amountMinor },
          { accountId, direction: "CREDIT", amountMinor },
        ],
      },
    },
    include: { entries: true },
  });
  return entries.find((e) => e.accountId === accountId)!;
}

async function seller() {
  const { tenant, owner } = await createTenant();
  const ref = { owner: "ORGANIZATION", organizationId: tenant.id, kind: "EARNINGS_PAYABLE" } as const;
  const accountId = await db.$transaction((tx) => ensureLedgerAccount(tx, ref));
  const staff = await createUser({ role: "admin" });
  actAs(staff);
  return { tenant, owner, ref, accountId, staff };
}

const prepare = (ledgerAccountId: string) => preparePayout({ ledgerAccountId });
const prepared = async (accountId: string) => {
  const result = await prepare(accountId);
  expect(result?.serverError).toBeUndefined();
  return db.payout.findUniqueOrThrow({
    where: { id: result!.data!.payoutId },
    include: { items: { orderBy: { ledgerEntryId: "asc" } } },
  });
};
const amounts = (payout: Awaited<ReturnType<typeof prepared>>) =>
  payout.items.map((i) => i.amountMinor).sort((a, b) => Number(a - b));
const positionOf = async (accountId: string, now = new Date()) =>
  (await payoutPositions(db, [accountId], now)).get(accountId)!;

describe("preparing a payout", () => {
  it("lists every sale; a refund before it is paid goes into the next one, and both pages say so", async () => {
    const { tenant, owner, accountId, staff } = await seller();
    const { course } = await createCourse(tenant.id, { priceMinor: 118_000n });
    const sell = async () => {
      const learner = await createUser();
      const { orderId } = await buy(learner, [course.id]);
      return { learner, item: await db.orderItem.findFirstOrThrow({ where: { orderId } }) };
    };
    const kept = await sell();
    const returned = await sell();
    const earned = kept.item.sellerEarningsMinor!;

    await staffOn(inDays(46), staff);
    const first = await prepared(accountId);
    expect(first).toMatchObject({ status: "DRAFT", amountMinor: 2n * earned });
    expect(amounts(first)).toEqual([earned, earned]);
    // Nothing has moved yet.
    expect(await db.ledgerTransaction.count({ where: { kind: "PAYOUT" } })).toBe(0);
    vi.useRealTimers();

    actAs(returned.learner);
    expect((await requestRefund({ orderItemId: returned.item.id }))?.serverError).toBeUndefined();
    const { id: refundId } = await db.refund.findFirstOrThrow();
    actAs(staff);
    const warned = async () =>
      textOf(await renderPage(AdminPayoutsPage())).includes("is being refunded or was given back");
    expect(await warned()).toBe(true);
    expect((await decideRefund({ refundId, decision: "APPROVED" }))?.serverError).toBeUndefined();
    // Given back by now, and still in the payout. On this day its other sale waits for nothing.
    await staffOn(inDays(46), staff);
    expect(await warned()).toBe(true);
    vi.useRealTimers();
    actAs(staff);

    const paid = await recordPayoutPaid({ payoutId: first.id, reference: "utr-first" });
    expect(paid?.serverError).toBeUndefined();
    expect(await db.$transaction((tx) => ledgerAccountBalance(tx, accountId))).toBe(-earned);
    expect(await positionOf(accountId)).toEqual({
      balanceMinor: -earned,
      preparedMinor: 0n,
      eligibleMinor: 0n,
      waitingMinor: 0n,
    });
    expect((await prepare(accountId))?.serverError).toContain("given back");

    await sell();
    await sell();
    await staffOn(inDays(46), staff);
    const second = await prepared(accountId);
    expect(second.amountMinor).toBe(earned);
    expect(amounts(second)).toEqual([-earned, earned, earned]);
    expect(await warned()).toBe(false);
    vi.useRealTimers();

    actAs(owner);
    const page = textOf(
      await renderPage(EarningsPage({ params: Promise.resolve({ tenantSlug: tenant.slug }) })),
    );
    expect(page).toContain("UTR-FIRST");
    expect(page).toContain(`Refund · ${course.title}`);
    expect(page).toContain(`Sale · ${course.title}`);
  });

  it("two people at once, and a second click, get one payout with each entry once", async () => {
    const { accountId, staff } = await seller();
    await earn(accountId, 700n, "one");
    await earn(accountId, 300n, "two");
    const colleague = await createUser({ role: "admin" });
    const results = await Promise.all(
      [staff, colleague, staff].map((who) => runAs(who, () => prepare(accountId))),
    );
    expect(results.map((r) => r?.serverError)).toEqual([undefined, undefined, undefined]);
    expect(new Set(results.map((r) => r?.data?.payoutId)).size).toBe(1);
    expect(await db.payout.count()).toBe(1);
    expect(await db.payoutItem.count()).toBe(2);
  });

  it("is paid once by two people, and by one of paying and cancelling", async () => {
    const { accountId, staff } = await seller();
    await earn(accountId, 500n, "one");
    const { id: payoutId } = await prepared(accountId);
    const colleague = await createUser({ role: "admin" });
    const [mine, theirs, cancelled] = await Promise.all([
      runAs(staff, () => recordPayoutPaid({ payoutId, reference: "utr-mine" })),
      runAs(colleague, () => recordPayoutPaid({ payoutId, reference: "utr-theirs" })),
      runAs(colleague, () => releasePayout({ payoutId, outcome: "CANCELLED" })),
    ]);
    expect([mine, theirs, cancelled].filter((r) => r?.data?.ok)).toHaveLength(1);
    const posted = await db.ledgerTransaction.count({ where: { kind: "PAYOUT" } });
    const { status } = await db.payout.findUniqueOrThrow({ where: { id: payoutId } });
    expect(posted).toBe(status === "PAID" ? 1 : 0);
    expect(await db.payoutItem.count({ where: { releasedAt: null } })).toBe(posted);
  });

  it("a failed or cancelled one frees its entries for the next", async () => {
    const { accountId } = await seller();
    await earn(accountId, 500n, "one");
    const failed = await prepared(accountId);
    const fail = () =>
      releasePayout({ payoutId: failed.id, outcome: "FAILED", reason: "Wrong account number" });
    expect((await fail())?.serverError).toBeUndefined();
    expect((await fail())?.serverError).toBeUndefined();
    expect((await recordPayoutPaid({ payoutId: failed.id, reference: "utr-x" }))?.serverError).toContain(
      "cancelled",
    );
    expect(await positionOf(accountId)).toMatchObject({ balanceMinor: 500n, eligibleMinor: 500n });

    const cancelled = await prepared(accountId);
    await releasePayout({ payoutId: cancelled.id, outcome: "CANCELLED" });
    await earn(accountId, 200n, "two");
    const last = await prepared(accountId);
    expect(amounts(last)).toEqual([200n, 500n]);
    expect((await recordPayoutPaid({ payoutId: last.id, reference: "utr-last" }))?.serverError).toBeUndefined();
    expect((await positionOf(accountId)).balanceMinor).toBe(0n);
    expect((await releasePayout({ payoutId: last.id, outcome: "CANCELLED" }))?.serverError).toBeTruthy();
  });

  it("only staff can, and only for a seller or a mentor", async () => {
    const { owner, accountId } = await seller();
    await earn(accountId, 500n, "one");
    const revenue = await db.ledgerAccount.findFirstOrThrow({ where: { ownerKind: "PLATFORM" } });
    expect((await prepare(revenue.id))?.serverError).toContain("not found");
    const { id: payoutId } = await prepared(accountId);
    actAs(owner);
    expect((await prepare(accountId))?.serverError).toContain("Admin");
    expect((await recordPayoutPaid({ payoutId, reference: "utr-1" }))?.serverError).toContain("Admin");
    expect((await releasePayout({ payoutId, outcome: "CANCELLED" }))?.serverError).toContain("Admin");
  });

  it("a mentor sees the fees in theirs", async () => {
    const mentor: TestUser = await createUser();
    const profile = await db.mentorProfile.create({
      data: { userId: mentor.id, headline: "Mentor", status: "ACTIVE" },
    });
    const accountId = await db.$transaction((tx) =>
      ensureLedgerAccount(tx, {
        owner: "MENTOR",
        mentorProfileId: profile.id,
        kind: "EARNINGS_PAYABLE",
      }),
    );
    await earn(accountId, 10_000n, "Two reviews");
    actAs(await createUser({ role: "admin" }));
    const { id: payoutId } = await prepared(accountId);
    await recordPayoutPaid({ payoutId, reference: "utr-mentor" });
    actAs(mentor);
    const page = textOf(await renderPage(MentorDashboardPage()));
    expect(page).toContain("UTR-MENTOR");
    expect(page).toContain("Two reviews");
  });
});

describe("money of a kind that is not named as payable", () => {
  it("waits, however old it is, and is in no payout", async () => {
    const { accountId } = await seller();
    const { tenant: buyer } = await createTenant({ type: "COMPANY" });
    const license = await db.license.create({
      data: {
        organizationId: buyer.id,
        kind: "CATALOG",
        scopeAll: true,
        seats: 1,
        startsAt: inDays(-1),
        endsAt: inDays(30),
      },
    });
    const payment = await db.payment.create({
      data: {
        licenseId: license.id,
        provider: "RAZORPAY",
        mode: "TEST",
        providerPaymentRef: "pay_unnamed",
        amountMinor: 900n,
        status: "CAPTURED",
        capturedAt: new Date(),
      },
    });
    await earn(accountId, 100n, "named");
    const revenue = await db.ledgerAccount.findFirstOrThrow({ where: { ownerKind: "PLATFORM" } });
    await db.ledgerTransaction.create({
      data: {
        kind: "CONTRACT_PAYMENT",
        idempotencyKey: "test:unnamed",
        paymentId: payment.id,
        postedAt: inDays(-400),
        entries: {
          create: [
            { accountId: revenue.id, direction: "DEBIT", amountMinor: 900n },
            { accountId, direction: "CREDIT", amountMinor: 900n },
          ],
        },
      },
    });
    expect(await positionOf(accountId)).toMatchObject({
      balanceMinor: 1_000n,
      eligibleMinor: 100n,
      waitingMinor: 900n,
    });
    expect(amounts(await prepared(accountId))).toEqual([100n]);
  });
});

describe("a payout from before payouts had lines", () => {
  it("is taken off the next one as a line of its own", async () => {
    const { accountId, ref } = await seller();
    await earn(accountId, 1_000n, "old sales");
    const old = await db.$transaction(async (tx) => {
      // The rule did not exist when it was recorded.
      await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
      return tx.payout.create({
        data: {
          accountId,
          amountMinor: 400n,
          status: "PAID",
          providerRef: "UTR-OLD",
          processedAt: new Date(),
        },
      });
    });
    await db.$transaction((tx) =>
      postLedgerTransaction(tx, {
        kind: "PAYOUT",
        idempotencyKey: ledgerKeys.payout(old.id),
        lines: payoutRecipe({ account: ref, amountMinor: 400n }),
        payoutId: old.id,
      }),
    );
    expect(await positionOf(accountId)).toMatchObject({ balanceMinor: 600n, eligibleMinor: 600n });
    const next = await prepared(accountId);
    expect(next.amountMinor).toBe(600n);
    expect(amounts(next)).toEqual([-400n, 1_000n]);
    await recordPayoutPaid({ payoutId: next.id, reference: "utr-next" });
    expect((await positionOf(accountId)).balanceMinor).toBe(0n);
  });
});

describe("the database", () => {
  async function twoEntries() {
    const s = await seller();
    const a = await earn(s.accountId, 700n, "one");
    const b = await earn(s.accountId, 300n, "two");
    const make = (amountMinor: bigint, lines: Array<{ ledgerEntryId: string; amountMinor: bigint }>) =>
      db.payout.create({ data: { accountId: s.accountId, amountMinor, items: { create: lines } } });
    return { ...s, a, b, make };
  }

  it("refuses a payout that is not the sum of its lines, and a line that is not its entry", async () => {
    const { a, b, make, accountId } = await twoEntries();
    const [lineA, lineB] = [a, b].map((e) => ({ ledgerEntryId: e.id, amountMinor: e.amountMinor }));
    await expect(make(999n, [lineA!, lineB!])).rejects.toSatisfy(refused("add up to"));
    await expect(make(700n, [])).rejects.toSatisfy(refused("add up to"));
    await expect(make(600n, [{ ...lineA!, amountMinor: 600n }])).rejects.toSatisfy(
      refused("not the amount of its ledger entry"),
    );
    const other = await seller();
    await expect(
      db.payout.create({
        data: { accountId: other.accountId, amountMinor: 700n, items: { create: [lineA!] } },
      }),
    ).rejects.toThrow();
    const payout = await make(1_000n, [lineA!, lineB!]);
    // The same entry a second time.
    await expect(make(700n, [lineA!])).rejects.toThrow(/[Uu]nique/);
    await expect(
      db.payout.update({ where: { id: payout.id }, data: { amountMinor: 900n } }),
    ).rejects.toSatisfy(refused("add up to"));
    expect(await db.payout.count({ where: { accountId } })).toBe(1);
  });

  it("keeps lines and finished payouts as they are", async () => {
    const { a, make } = await twoEntries();
    const { id } = await make(700n, [{ ledgerEntryId: a.id, amountMinor: 700n }]);
    const line = await db.payoutItem.findFirstOrThrow();
    const change = (data: Parameters<typeof db.payoutItem.update>[0]["data"]) =>
      db.payoutItem.update({ where: { id: line.id }, data });
    await expect(change({ amountMinor: 1n })).rejects.toSatisfy(refused("append-only"));
    await expect(db.payoutItem.delete({ where: { id: line.id } })).rejects.toSatisfy(refused("append-only"));
    await expect(db.$executeRaw`TRUNCATE "payout_items"`).rejects.toSatisfy(refused("append-only"));
    // Letting go of a line is for a payout that is over, and a payout that is over lets go of all.
    await expect(change({ releasedAt: new Date() })).rejects.toSatisfy(refused("add up to"));
    await expect(
      db.payout.update({ where: { id }, data: { status: "CANCELLED" } }),
    ).rejects.toSatisfy(refused("still holds"));

    await recordPayoutPaid({ payoutId: id, reference: "utr-paid" });
    await expect(
      db.payout.update({ where: { id }, data: { status: "FAILED" } }),
    ).rejects.toSatisfy(refused("append-only"));
  });
});
