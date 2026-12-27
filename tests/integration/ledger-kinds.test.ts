import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { recordLicensePayment } from "@/actions/license";
import { recordPayout } from "@/actions/ops";
import { decideRefund, requestRefund } from "@/actions/refunds";
import EarningsPage from "@/app/(studio)/studio/[tenantSlug]/earnings/page";
import { Prisma } from "@/generated/prisma/client";
import { LedgerTransactionKind } from "@/generated/prisma/enums";
import { HOLDING_DISPUTE_SQL } from "@/lib/commerce/dispute-hold";
import { ensureLedgerAccount, ledgerAccountBalances } from "@/lib/commerce/ledger";
import {
  payoutPosition,
  payoutPositions,
  SELLER_PAYOUT_WAIT_DAYS,
} from "@/lib/commerce/payout-eligibility";
import { financialYearTurnoverMinor } from "@/lib/commerce/turnover";
import { db } from "@/lib/db";
import { redeemFromCreditPool } from "@/lib/enterprise/credit";

import { renderPage, textOf } from "../support/render";
import { buy, deliverWebhook } from "./support/checkout";
import { databaseMessage } from "./support/database-error";
import { boughtProject, createCourse, createTenant, createUser } from "./support/fixtures";
import { actAs } from "./support/session";

/** What a ledger row says it is, what it must name, and that telling kinds apart moved no money rule. */

const DAY = 86_400_000;
const PRICE = 118_000n;
/** The seller's part of PRICE with the test GST and commission. */
const EARNED = 88_890n;
const inDays = (days: number) => new Date(Date.now() + days * DAY);

let deliveries = 0;
async function dispute(name: "created" | "lost", paymentRef: string) {
  const now = Math.floor(Date.now() / 1000);
  const amount = Number(PRICE);
  const response = await deliverWebhook(
    {
      event: `payment.dispute.${name}`,
      created_at: now,
      payload: {
        payment: { entity: { id: paymentRef, amount, currency: "INR" } },
        dispute: {
          entity: {
            id: `disp_${paymentRef}`,
            payment_id: paymentRef,
            amount,
            amount_deducted: name === "lost" ? amount : 0,
            currency: "INR",
            reason_code: "goods_not_received",
            respond_by: now + 2 * 86_400,
            status: name === "created" ? "open" : name,
            phase: "chargeback",
          },
        },
      },
    },
    `evt_kinds_${++deliveries}`,
  );
  expect(response.status).toBe(200);
}

/**
 * One seller with a sale, a disputed sale, a refunded one, a lost one and a credit-pool redemption paid for by a
 * college's contract (with tax deducted), and another whose sale of 60 days ago was lost today.
 */
async function everyKindOfSale() {
  const { tenant: seller, owner } = await createTenant();
  const staff = await createUser({ role: "admin" });
  const sell = async () => {
    const { course } = await createCourse(seller.id, { priceMinor: PRICE });
    const learner = await createUser();
    const { orderId, providerPaymentRef } = await buy(learner, [course.id]);
    const item = await db.orderItem.findFirstOrThrow({ where: { orderId } });
    return { learner, item, paymentRef: providerPaymentRef };
  };
  await sell();
  const disputed = await sell();
  await dispute("created", disputed.paymentRef);
  const lost = await sell();
  await dispute("lost", lost.paymentRef);
  const refunded = await sell();
  actAs(refunded.learner);
  expect((await requestRefund({ orderItemId: refunded.item.id }))?.serverError).toBeUndefined();
  const refund = await db.refund.findFirstOrThrow({ where: { orderItemId: refunded.item.id } });
  actAs(staff);
  const decided = await decideRefund({ refundId: refund.id, decision: "APPROVED" });
  expect(decided?.serverError).toBeUndefined();

  const { tenant: college } = await createTenant({ type: "COLLEGE" });
  await db.organization.update({ where: { id: college.id }, data: { stateCode: "27" } });
  const pool = await db.license.create({
    data: {
      organizationId: college.id,
      kind: "CREDIT_POOL",
      seats: 0,
      startsAt: inDays(-1),
      endsAt: inDays(60),
      status: "ACTIVE",
      activatedAt: new Date(),
    },
  });
  const paid = await recordLicensePayment({
    licenseId: pool.id,
    amountRupees: 1_800,
    taxDeductedRupees: 200,
    reference: "UTR-POOL",
  });
  expect(paid?.serverError).toBeUndefined();
  const student = await createUser();
  await db.membership.create({
    data: { organizationId: college.id, userId: student.id, role: "ORG_STUDENT" },
  });
  const { course: pooled } = await createCourse(seller.id, { priceMinor: PRICE });
  const redemption = await redeemFromCreditPool({
    licenseId: pool.id,
    userId: student.id,
    itemType: "COURSE",
    courseId: pooled.id,
  });

  const old = await boughtProject();
  const oldPayment = await db.payment.findFirstOrThrow({ where: { orderId: old.item.orderId } });
  const [clearing, oldAccount] = await db.$transaction(async (tx) => [
    await ensureLedgerAccount(tx, { owner: "PLATFORM", kind: "GATEWAY_CLEARING" }),
    await ensureLedgerAccount(tx, {
      owner: "ORGANIZATION",
      organizationId: old.tenant.id,
      kind: "EARNINGS_PAYABLE",
    }),
  ]);
  await db.ledgerTransaction.create({
    data: {
      kind: "SALE",
      idempotencyKey: `sale:${old.item.id}`,
      paymentId: oldPayment.id,
      orderItemId: old.item.id,
      postedAt: inDays(-60),
      entries: {
        create: [
          { accountId: clearing!, direction: "DEBIT", amountMinor: EARNED },
          { accountId: oldAccount!, direction: "CREDIT", amountMinor: EARNED },
        ],
      },
    },
  });
  await dispute("lost", oldPayment.providerPaymentRef!);

  const account = await db.ledgerAccount.findFirstOrThrow({ where: { organizationId: seller.id } });
  return {
    seller,
    owner,
    staff,
    account: account.id,
    oldAccount: oldAccount!,
    redemptionId: redemption.redemptionId,
    pooledTitle: pooled.title,
  };
}

/**
 * The payout rule as it was while contract payments and redemptions were a plain SALE, word for word, over the same
 * rows with their old kinds.
 */
async function positionsBefore(accountIds: string[], now: Date) {
  const soldBy = new Date(now.getTime() - SELLER_PAYOUT_WAIT_DAYS * DAY);
  const before = Prisma.sql`"ledger_transactions" AS (
    SELECT "id", "order_item_id", "refund_id", "posted_at",
           CASE WHEN "kind"::text IN ('CONTRACT_PAYMENT', 'POOL_REDEMPTION') THEN 'SALE'
                WHEN "kind"::text = 'CONTRACT_PAYMENT_REVERSAL' THEN 'ADJUSTMENT'
                ELSE "kind"::text END AS "kind"
    FROM public."ledger_transactions"
  )`;
  const held = await db.$queryRaw<Array<{ accountId: string; heldMinor: bigint }>>`
    WITH ${before}, sales AS (
      SELECT e."account_id", t."order_item_id", min(t."posted_at") AS sold_at,
             sum(CASE e."direction" WHEN 'CREDIT' THEN e."amount_minor" ELSE -e."amount_minor" END) AS owed
      FROM "ledger_entries" e
      JOIN "ledger_transactions" t ON t."id" = e."transaction_id"
      JOIN "ledger_accounts" a ON a."id" = e."account_id"
      WHERE e."account_id" = ANY(${accountIds}::uuid[]) AND a."owner_kind" = 'ORGANIZATION'
        AND (t."order_item_id" IS NOT NULL OR t."kind" = 'SALE')
      GROUP BY e."account_id", t."order_item_id", CASE WHEN t."order_item_id" IS NULL THEN t."id" END
    )
    SELECT s."account_id"::text AS "accountId", sum(s.owed)::bigint AS "heldMinor"
    FROM sales s
    WHERE s.owed > 0 AND (
      s.sold_at > ${soldBy}::timestamptz
      OR EXISTS (
        SELECT 1 FROM "refunds" r
        WHERE r."order_item_id" = s."order_item_id"
          AND (r."status" IN ('REQUESTED', 'APPROVED', 'PROCESSING')
               OR (r."status" = 'FAILED' AND r."failure_closed_at" IS NULL))
      )
      OR EXISTS (
        SELECT 1 FROM "order_items" i
        JOIN "payments" p ON p."order_id" = i."order_id"
        JOIN "payment_disputes" d ON d."payment_id" = p."id"
        WHERE i."id" = s."order_item_id" AND ${HOLDING_DISPUTE_SQL}
      )
    )
    GROUP BY s."account_id"`;
  const reversed = await db.$queryRaw<Array<{ accountId: string; reversedMinor: bigint }>>`
    WITH ${before}
    SELECT e."account_id"::text AS "accountId",
           sum(CASE e."direction" WHEN 'DEBIT' THEN e."amount_minor" ELSE -e."amount_minor" END)::bigint AS "reversedMinor"
    FROM "ledger_entries" e
    JOIN "ledger_transactions" t ON t."id" = e."transaction_id"
    JOIN "ledger_transactions" sale ON sale."order_item_id" = t."order_item_id" AND sale."kind" = 'SALE'
    WHERE e."account_id" = ANY(${accountIds}::uuid[])
      AND (t."kind" IN ('REFUND', 'CHARGEBACK') OR (t."kind" = 'ADJUSTMENT' AND t."refund_id" IS NOT NULL))
      AND sale."posted_at" <= t."posted_at" - make_interval(days => ${SELLER_PAYOUT_WAIT_DAYS}::int)
      AND NOT EXISTS (
        SELECT 1 FROM "ledger_entries" pe
        JOIN "ledger_transactions" payout ON payout."id" = pe."transaction_id"
        WHERE pe."account_id" = e."account_id" AND payout."kind" = 'PAYOUT' AND payout."posted_at" >= t."posted_at"
      )
    GROUP BY e."account_id"`;
  const balances = await ledgerAccountBalances(db, accountIds);
  return new Map(
    accountIds.map((id) => [
      id,
      payoutPosition(
        balances.get(id)!,
        held.find((row) => row.accountId === id)?.heldMinor ?? 0n,
        reversed.find((row) => row.accountId === id)?.reversedMinor,
      ),
    ]),
  );
}

describe("a contract payment and a redemption are not a plain sale", () => {
  it(
    "in the books, and no payout, page or limit counts them differently",
    { timeout: 60_000 },
    async () => {
      const s = await everyKindOfSale();
      const kinds = await db.ledgerTransaction.groupBy({ by: ["kind"], _count: { _all: true } });
      expect(Object.fromEntries(kinds.map((k) => [k.kind, k._count._all]))).toEqual({
        SALE: 5,
        CONTRACT_PAYMENT: 1,
        POOL_REDEMPTION: 1,
        REFUND: 1,
        CHARGEBACK: 2,
      });
      expect(
        await db.ledgerTransaction.findFirstOrThrow({ where: { kind: "POOL_REDEMPTION" } }),
      ).toMatchObject({ poolRedemptionId: s.redemptionId, orderItemId: null });
      expect(
        await db.ledgerTransaction.findFirstOrThrow({
          where: { kind: "CONTRACT_PAYMENT" },
          include: { payment: true },
        }),
      ).toMatchObject({ payment: { providerPaymentRef: "UTR-POOL" } });

      // The sale, the disputed sale and the redemption are owed. The dispute holds one of them for good.
      const accounts = [s.account, s.oldAccount];
      const seller = async (now: Date) => (await payoutPositions(db, accounts, now)).get(s.account);
      expect(await seller(inDays(44))).toMatchObject({
        balanceMinor: 3n * EARNED,
        eligibleMinor: 0n,
        waitingMinor: 3n * EARNED,
      });
      expect(await seller(inDays(46))).toMatchObject({
        eligibleMinor: 2n * EARNED,
        waitingMinor: EARNED,
      });
      expect((await payoutPositions(db, accounts, new Date())).get(s.oldAccount)).toMatchObject({
        balanceMinor: 0n,
        alreadySentMaxMinor: EARNED,
      });
      const sameAsBefore = async () => {
        for (const days of [0, 44, 46, 400]) {
          const now = inDays(days);
          expect(await payoutPositions(db, accounts, now)).toEqual(
            await positionsBefore(accounts, now),
          );
        }
      };
      await sameAsBefore();
      actAs(s.staff);
      const sent = await recordPayout({
        ledgerAccountId: s.oldAccount,
        amountRupees: Number(EARNED) / 100,
        reference: "utr-old",
        alreadySent: true,
      });
      expect(sent?.serverError).toBeUndefined();
      await sameAsBefore();

      // The studio's page: a redemption is money earned, and was never one of its order items.
      actAs(s.owner);
      const page = textOf(
        await renderPage(EarningsPage({ params: Promise.resolve({ tenantSlug: s.seller.slug }) })),
      );
      expect(page).toContain("Gross sales");
      expect(page).toContain("₹2,360");
      expect(page).toContain("₹1,777.80");
      expect(page).toContain(`Sale Credit-pool redemption: ${s.pooledTitle}`);

      // The GST limit counts money received and the tax deducted from it; a redemption brings in none.
      expect(await financialYearTurnoverMinor(new Date())).toBe(200_000n);
      await db.payment.updateMany({ where: { provider: "RAZORPAY" }, data: { mode: "LIVE" } });
      expect(await financialYearTurnoverMinor(new Date())).toBe(200_000n + 5n * PRICE);
    },
  );

  it("a redemption of the platform's own course moves no money, so nothing is posted", async () => {
    const { tenant: platform } = await createTenant();
    await db.organization.update({ where: { id: platform.id }, data: { isPlatform: true } });
    const { course } = await createCourse(platform.id, { priceMinor: PRICE });
    const { tenant: college } = await createTenant({ type: "COLLEGE" });
    const student = await createUser();
    await db.membership.create({
      data: { organizationId: college.id, userId: student.id, role: "ORG_STUDENT" },
    });
    const pool = await db.license.create({
      data: {
        organizationId: college.id,
        kind: "CREDIT_POOL",
        seats: 0,
        creditAllowanceMinor: PRICE,
        startsAt: inDays(-1),
        endsAt: inDays(60),
        status: "ACTIVE",
        activatedAt: new Date(),
      },
    });
    await redeemFromCreditPool({
      licenseId: pool.id,
      userId: student.id,
      itemType: "COURSE",
      courseId: course.id,
    });
    const redemption = await db.poolRedemption.findFirstOrThrow({
      include: { ledgerTransaction: true },
    });
    expect(redemption.ledgerTransaction).toBeNull();
  });
});

const LINKS = [
  "payment_id",
  "order_item_id",
  "refund_id",
  "dispute_id",
  "payout_id",
  "subscription_id",
  "project_run_id",
  "project_review_id",
  "pool_redemption_id",
] as const;
type Link = (typeof LINKS)[number];

/** What each kind must name, and what else it may. */
const RULES: Record<LedgerTransactionKind, { must: Link[]; may?: Link[] }> = {
  SALE: { must: ["payment_id", "order_item_id"] },
  CONTRACT_PAYMENT: { must: ["payment_id"] },
  CONTRACT_PAYMENT_REVERSAL: { must: ["payment_id"] },
  POOL_REDEMPTION: { must: ["pool_redemption_id"], may: ["project_run_id"] },
  SUBSCRIPTION_SALE: { must: ["payment_id", "subscription_id"] },
  REFUND: { must: ["payment_id", "order_item_id", "refund_id"] },
  // Or a subscription instead of the order item; both cases are checked below.
  CHARGEBACK: { must: ["payment_id", "dispute_id", "order_item_id"] },
  MENTOR_FEE: { must: ["project_review_id", "project_run_id"] },
  PAYOUT: { must: ["payout_id"] },
  ADJUSTMENT: {
    must: [],
    may: [
      "payment_id",
      "order_item_id",
      "dispute_id",
      "payout_id",
      "subscription_id",
      "project_run_id",
    ],
  },
};

/**
 * Whether the links are right for the kind. Nothing is stored: the ids are made up and there are no entries, so a row
 * with the right links is refused by a foreign key, or at commit for having no entries.
 */
async function linksAccepted(kind: LedgerTransactionKind, links: readonly Link[]) {
  const columns = links.map((link) => `, "${link}"`).join("");
  const values = links.map(() => `, '${randomUUID()}'`).join("");
  const refusal = await db
    .$executeRawUnsafe(
      `INSERT INTO "ledger_transactions" ("id", "kind", "idempotency_key"${columns})
       VALUES ('${randomUUID()}', '${kind}', 'test:${randomUUID()}'${values})`,
    )
    .then(() => "", databaseMessage);
  if (/ledger_transactions_links_match_kind/.test(refusal)) return false;
  expect(refusal, `${kind} ${links.join(" ")}`).toMatch(/foreign key|at least 2 are required/i);
  return true;
}

describe("the database checks what each kind names", () => {
  it.each(Object.values(LedgerTransactionKind))("%s", async (kind) => {
    const { must, may = [] } = RULES[kind];
    expect(await linksAccepted(kind, must)).toBe(true);
    for (const link of must) {
      expect(
        await linksAccepted(
          kind,
          must.filter((l) => l !== link),
        ),
        `without ${link}`,
      ).toBe(false);
    }
    for (const link of LINKS.filter((l) => !must.includes(l))) {
      expect(await linksAccepted(kind, [...must, link]), `with ${link}`).toBe(may.includes(link));
    }
  });

  it("a lost dispute takes back a subscription charge or an order item, and a corrected refund names its item", async () => {
    expect(await linksAccepted("CHARGEBACK", ["payment_id", "dispute_id", "subscription_id"])).toBe(
      true,
    );
    expect(await linksAccepted("ADJUSTMENT", ["order_item_id", "refund_id"])).toBe(true);
    expect(await linksAccepted("ADJUSTMENT", ["refund_id"])).toBe(false);
  });

  it("one redemption is posted once, whatever the key", async () => {
    const { redemptionId } = await everyKindOfSale();
    await expect(
      db.ledgerTransaction.create({
        data: {
          kind: "POOL_REDEMPTION",
          idempotencyKey: "test:second",
          poolRedemptionId: redemptionId,
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });
});

/** What the links were called when that migration ran. */
const THEN: Partial<Record<Link, string>> = {
  project_run_id: "project_instance_id",
  pool_redemption_id: "license_consumption_id",
};
const LINKS_THEN = LINKS.map((link) => THEN[link] ?? link);

describe("the migration that split the kinds", () => {
  it("gives rows posted before it their kind and link, with the append-only guard on", async () => {
    const consumption = randomUUID();
    const id = randomUUID();
    const migration = readFileSync(
      "prisma/migrations/20261227230000_ledger_kinds/migration.sql",
      "utf8",
    )
      .replace(/^\s*--.*$/gm, "")
      .split(/;\s*(?:\n|$)/)
      .filter((statement) => statement.trim());
    const rows: Array<[kind: string, key: string, links: Record<string, string>]> = [
      ["SALE", `sale:${id}`, { payment_id: id, order_item_id: id }],
      ["SALE", `license-payment:${id}`, { payment_id: id }],
      ["ADJUSTMENT", `license-payment-reversed:${id}`, { payment_id: id }],
      ["SALE", `pool-redemption:${consumption}`, { project_instance_id: id }],
      ["ADJUSTMENT", `refund-failed:${id}`, { order_item_id: id, refund_id: id }],
      ["MENTOR_FEE", `mentor-fee:${id}`, { project_instance_id: id, project_review_id: id }],
      ["PAYOUT", `payout:${id}`, { payout_id: id }],
    ];

    // The table as it was, in a schema of its own that is rolled back.
    let after: Array<{ key: string; kind: string; redemption: string | null }> = [];
    let guards = 0;
    const undo = new Error("undo");
    await db
      .$transaction(
        async (tx) => {
          for (const statement of [
            `CREATE SCHEMA "ledger_before"`,
            `SET LOCAL search_path = "ledger_before"`,
            `CREATE TYPE "LedgerTransactionKind" AS ENUM ('SALE', 'SUBSCRIPTION_SALE', 'REFUND', 'CHARGEBACK', 'MENTOR_FEE', 'MENTOR_FEE_REVERSAL', 'PAYOUT', 'PAYOUT_REVERSAL', 'ADJUSTMENT')`,
            `CREATE TABLE "license_consumptions" ("id" uuid PRIMARY KEY)`,
            `INSERT INTO "license_consumptions" VALUES ('${consumption}')`,
            `CREATE TABLE "ledger_transactions" (
               "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(), "kind" "LedgerTransactionKind" NOT NULL,
               "idempotency_key" text NOT NULL UNIQUE, "posted_at" timestamptz NOT NULL DEFAULT now(),
               ${LINKS_THEN.filter((l) => l !== "license_consumption_id")
                 .map((l) => `"${l}" uuid`)
                 .join(", ")},
               CONSTRAINT "ledger_transactions_mentor_fee_has_review" CHECK ("kind" <> 'MENTOR_FEE' OR "project_review_id" IS NOT NULL))`,
            `CREATE INDEX "ledger_transactions_kind_posted_at_idx" ON "ledger_transactions"("kind", "posted_at")`,
            `CREATE UNIQUE INDEX "ledger_transactions_one_mentor_fee_per_review_key" ON "ledger_transactions"("project_review_id") WHERE (kind = 'MENTOR_FEE')`,
            `CREATE TRIGGER "ledger_transactions_immutable" BEFORE UPDATE OR DELETE ON "ledger_transactions"
             FOR EACH ROW EXECUTE FUNCTION public.reject_mutation()`,
            ...rows.map(([kind, key, links]) => {
              const columns = Object.keys(links)
                .map((l) => `, "${l}"`)
                .join("");
              const values = Object.values(links)
                .map((v) => `, '${v}'`)
                .join("");
              return `INSERT INTO "ledger_transactions" ("kind", "idempotency_key"${columns}) VALUES ('${kind}', '${key}'${values})`;
            }),
            ...migration,
          ]) {
            await tx.$executeRawUnsafe(statement);
          }
          after = await tx.$queryRawUnsafe(
            `SELECT "idempotency_key" AS "key", "kind"::text AS "kind", "license_consumption_id"::text AS "redemption"
             FROM "ledger_transactions"`,
          );
          [{ guards }] = await tx.$queryRawUnsafe<[{ guards: number }]>(
            `SELECT count(*)::int AS "guards" FROM pg_trigger
             WHERE tgrelid = '"ledger_before"."ledger_transactions"'::regclass
               AND tgname = 'ledger_transactions_immutable' AND tgenabled = 'O'`,
          );
          throw undo;
        },
        { timeout: 20_000 },
      )
      .catch((err: unknown) => {
        if (err !== undo) throw err;
      });

    expect(guards).toBe(1);
    expect(
      Object.fromEntries(after.map((row) => [row.key.split(":")[0], [row.kind, row.redemption]])),
    ).toEqual({
      sale: ["SALE", null],
      "license-payment": ["CONTRACT_PAYMENT", null],
      "license-payment-reversed": ["CONTRACT_PAYMENT_REVERSAL", null],
      "pool-redemption": ["POOL_REDEMPTION", consumption],
      "refund-failed": ["ADJUSTMENT", null],
      "mentor-fee": ["MENTOR_FEE", null],
      payout: ["PAYOUT", null],
    });
  });
});
