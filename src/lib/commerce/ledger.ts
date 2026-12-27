import "server-only";

import type { Prisma } from "@/generated/prisma/client";
import type { LedgerTransactionKind } from "@/generated/prisma/enums";
import {
  formatInvoiceNumber,
  indianFinancialYear,
  type InvoiceSeriesCode,
} from "@/lib/commerce/invoice-number";
import {
  creditNormalBalance,
  type LedgerAccountRef,
  type LedgerLine,
} from "@/lib/commerce/ledger-recipes";

type Tx = Prisma.TransactionClient;

function accountRow(ref: LedgerAccountRef, currency: string) {
  switch (ref.owner) {
    case "PLATFORM":
      return { ownerKind: "PLATFORM" as const, kind: ref.kind, currency };
    case "ORGANIZATION":
      return {
        ownerKind: "ORGANIZATION" as const,
        kind: ref.kind,
        currency,
        organizationId: ref.organizationId,
      };
    case "MENTOR":
      return {
        ownerKind: "MENTOR" as const,
        kind: ref.kind,
        currency,
        mentorProfileId: ref.mentorProfileId,
      };
    case "USER":
      return { ownerKind: "USER" as const, kind: ref.kind, currency, userId: ref.userId };
  }
}

function accountUnique(
  ref: LedgerAccountRef,
  currency: string,
): Prisma.LedgerAccountWhereUniqueInput {
  switch (ref.owner) {
    case "PLATFORM":
      return { kind_currency: { kind: ref.kind, currency }, ownerKind: "PLATFORM" };
    case "ORGANIZATION":
      return {
        organizationId_kind_currency: {
          organizationId: ref.organizationId,
          kind: ref.kind,
          currency,
        },
        ownerKind: "ORGANIZATION",
      };
    case "MENTOR":
      return {
        mentorProfileId_kind_currency: {
          mentorProfileId: ref.mentorProfileId,
          kind: ref.kind,
          currency,
        },
        ownerKind: "MENTOR",
      };
    case "USER":
      return {
        userId_kind_currency: { userId: ref.userId, kind: ref.kind, currency },
        ownerKind: "USER",
      };
  }
}

/**
 * Finds or creates the account on its partial unique. The insert skips on conflict instead of
 * raising, so two first postings for one owner never abort the surrounding transaction.
 */
export async function ensureLedgerAccount(tx: Tx, ref: LedgerAccountRef, currency = "INR") {
  const where = accountUnique(ref, currency);
  const existing = await tx.ledgerAccount.findUnique({ where, select: { id: true } });
  if (existing) return existing.id;
  await tx.ledgerAccount.createMany({ data: [accountRow(ref, currency)], skipDuplicates: true });
  return (await tx.ledgerAccount.findUniqueOrThrow({ where, select: { id: true } })).id;
}

/** The database refuses a kind without its links, or with another's (`ledger_transactions_links_match_kind`). */
export type LedgerPosting = {
  kind: LedgerTransactionKind;
  /** Natural key of the business event (see `ledgerKeys`); a second posting with it is a no-op. */
  idempotencyKey: string;
  lines: LedgerLine[];
  currency?: string;
  memo?: string;
  paymentId?: string;
  orderItemId?: string;
  refundId?: string;
  /** The lost dispute a CHARGEBACK answers. */
  disputeId?: string;
  payoutId?: string;
  projectInstanceId?: string;
  /** The completed review a MENTOR_FEE pays for. */
  projectReviewId?: string;
  subscriptionId?: string;
  /** The credit-pool redemption a POOL_REDEMPTION pays the seller for. */
  licenseConsumptionId?: string;
  createdById?: string;
};

/**
 * Posts one balanced transaction, or nothing when its idempotency key is already posted. The
 * header insert skips on the unique key, so a replay neither duplicates nor aborts `tx`; balance
 * is enforced at COMMIT by the database.
 */
export async function postLedgerTransaction(
  tx: Tx,
  posting: LedgerPosting,
): Promise<{ posted: boolean; transactionId: string | null }> {
  if (posting.lines.length === 0) return { posted: false, transactionId: null };
  const currency = posting.currency ?? "INR";
  const accountIds: string[] = [];
  for (const line of posting.lines)
    accountIds.push(await ensureLedgerAccount(tx, line.account, currency));

  const [header] = await tx.ledgerTransaction.createManyAndReturn({
    data: [
      {
        kind: posting.kind,
        idempotencyKey: posting.idempotencyKey,
        currency,
        memo: posting.memo,
        paymentId: posting.paymentId,
        orderItemId: posting.orderItemId,
        refundId: posting.refundId,
        disputeId: posting.disputeId,
        payoutId: posting.payoutId,
        projectInstanceId: posting.projectInstanceId,
        projectReviewId: posting.projectReviewId,
        subscriptionId: posting.subscriptionId,
        licenseConsumptionId: posting.licenseConsumptionId,
        createdById: posting.createdById,
      },
    ],
    skipDuplicates: true,
    select: { id: true },
  });
  if (!header) return { posted: false, transactionId: null };

  await tx.ledgerEntry.createMany({
    data: posting.lines.map((line, i) => ({
      transactionId: header.id,
      accountId: accountIds[i]!,
      direction: line.direction,
      amountMinor: line.amountMinor,
    })),
  });
  return { posted: true, transactionId: header.id };
}

/** Σ credit − Σ debit for one account; read under the account's row lock where it guards a debit. */
export async function ledgerAccountBalance(tx: Tx, accountId: string): Promise<bigint> {
  const sums = await tx.ledgerEntry.groupBy({
    by: ["direction"],
    where: { accountId },
    _sum: { amountMinor: true },
  });
  const sum = (direction: "DEBIT" | "CREDIT") =>
    sums.find((s) => s.direction === direction)?._sum.amountMinor ?? 0n;
  return creditNormalBalance({ debitMinor: sum("DEBIT"), creditMinor: sum("CREDIT") });
}

/** Credit-normal balances for many accounts at once, for read-only pages. */
export async function ledgerAccountBalances(
  db: Pick<Tx, "ledgerEntry">,
  accountIds: string[],
): Promise<Map<string, bigint>> {
  const balances = new Map<string, bigint>(accountIds.map((id) => [id, 0n]));
  if (accountIds.length === 0) return balances;
  const sums = await db.ledgerEntry.groupBy({
    by: ["accountId", "direction"],
    where: { accountId: { in: accountIds } },
    _sum: { amountMinor: true },
  });
  for (const s of sums) {
    const amount = s._sum.amountMinor ?? 0n;
    balances.set(
      s.accountId,
      (balances.get(s.accountId) ?? 0n) + (s.direction === "CREDIT" ? amount : -amount),
    );
  }
  return balances;
}

/** The lines of a posting that touches platform accounts only. */
export async function postedPlatformLines(tx: Tx, idempotencyKey: string): Promise<LedgerLine[]> {
  const { entries } = await tx.ledgerTransaction.findUniqueOrThrow({
    where: { idempotencyKey },
    select: {
      entries: {
        select: {
          direction: true,
          amountMinor: true,
          account: { select: { ownerKind: true, kind: true } },
        },
      },
    },
  });
  return entries.map(({ direction, amountMinor, account }) => {
    if (account.ownerKind !== "PLATFORM") {
      throw new Error(`posting ${idempotencyKey} is not on platform accounts only`);
    }
    return {
      account: { owner: "PLATFORM", kind: account.kind } as LedgerAccountRef,
      direction,
      amountMinor,
    };
  });
}

/**
 * Gapless numbering: the one source of invoice (`INV`), credit note (`CN`) and proforma (`PRO`) numbers. The row for a
 * series and financial year is created or incremented in one statement and stays locked until `tx`
 * ends, so a rolled-back document gives its number back and two at once cannot share one.
 */
export async function nextInvoiceNumber(tx: Tx, series: InvoiceSeriesCode, issuedAt: Date) {
  const financialYear = indianFinancialYear(issuedAt);
  const [row] = await tx.$queryRaw<Array<{ issued: number }>>`
    INSERT INTO "invoice_series" ("id", "series", "financial_year", "next_number", "updated_at")
    VALUES (gen_random_uuid(), ${series}, ${financialYear}, 2, now())
    ON CONFLICT ("series", "financial_year")
      DO UPDATE SET "next_number" = "invoice_series"."next_number" + 1, "updated_at" = now()
    RETURNING "next_number" - 1 AS "issued"
  `;
  return formatInvoiceNumber(series, financialYear, row!.issued);
}
