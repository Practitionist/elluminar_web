import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { db } from "@/lib/db";

import { databaseMessage } from "./support/database-error";
import { createLedgerAccount, createTenant } from "./support/fixtures";

/**
 * The ledger is history: a committed transaction cannot gain entries, and an account cannot change whose
 * money it holds or in which currency. Enforced by triggers in prisma/migrations/0_init/migration.sql
 * (section 5), so these tests go through raw SQL and Prisma alike.
 */

async function accounts() {
  return {
    clearing: await createLedgerAccount("GATEWAY_CLEARING"),
    revenue: await createLedgerAccount("PLATFORM_REVENUE"),
  };
}

describe("ledger transactions are closed at commit", () => {
  it("rejects a balanced pair added to a transaction committed earlier", async () => {
    const { clearing, revenue } = await accounts();
    const txn = await db.ledgerTransaction.create({
      data: {
        kind: "ADJUSTMENT",
        idempotencyKey: "test:closed",
        entries: {
          create: [
            { accountId: clearing.id, direction: "DEBIT", amountMinor: 500n },
            { accountId: revenue.id, direction: "CREDIT", amountMinor: 500n },
          ],
        },
      },
    });

    // Balanced, so the deferred balance check alone would let it through.
    await expect(
      db.ledgerEntry.createMany({
        data: [
          { transactionId: txn.id, accountId: clearing.id, direction: "DEBIT", amountMinor: 9n },
          { transactionId: txn.id, accountId: revenue.id, direction: "CREDIT", amountMinor: 9n },
        ],
      }),
    ).rejects.toSatisfy((err) =>
      /not open in this database transaction/.test(databaseMessage(err)),
    );
    await expect(
      db.$executeRawUnsafe(
        `INSERT INTO "ledger_entries" ("id", "transaction_id", "account_id", "direction", "amount_minor")
         VALUES (gen_random_uuid(), '${txn.id}', '${clearing.id}', 'DEBIT', 9),
                (gen_random_uuid(), '${txn.id}', '${revenue.id}', 'CREDIT', 9)`,
      ),
    ).rejects.toSatisfy((err) =>
      /not open in this database transaction/.test(databaseMessage(err)),
    );
    expect(await db.ledgerEntry.count({ where: { transactionId: txn.id } })).toBe(2);
  });

  it("accepts entries written after their header in the same transaction, across a savepoint", async () => {
    const { clearing, revenue } = await accounts();
    const id = await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SAVEPOINT header");
      const [header] = await tx.ledgerTransaction.createManyAndReturn({
        data: [{ kind: "ADJUSTMENT", idempotencyKey: "test:savepoint" }],
        select: { id: true },
      });
      await tx.$executeRawUnsafe("RELEASE SAVEPOINT header");
      await tx.ledgerEntry.createMany({
        data: [
          {
            transactionId: header!.id,
            accountId: clearing.id,
            direction: "DEBIT",
            amountMinor: 7n,
          },
          {
            transactionId: header!.id,
            accountId: revenue.id,
            direction: "CREDIT",
            amountMinor: 7n,
          },
        ],
      });
      return header!.id;
    });
    expect(await db.ledgerEntry.count({ where: { transactionId: id } })).toBe(2);
  });

  it("a header rolled back to its savepoint opens nothing", async () => {
    const { clearing, revenue } = await accounts();
    const id = randomUUID();
    await expect(
      db.$transaction(async (tx) => {
        await tx.$executeRawUnsafe("SAVEPOINT header");
        await tx.$executeRawUnsafe(
          `INSERT INTO "ledger_transactions" ("id", "kind", "idempotency_key")
           VALUES ('${id}', 'ADJUSTMENT', 'test:rolled-back')`,
        );
        await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT header");
        // Refused by the open-transaction rule, before the foreign key notices the header is gone.
        await tx.ledgerEntry.createMany({
          data: [
            { transactionId: id, accountId: clearing.id, direction: "DEBIT", amountMinor: 1n },
            { transactionId: id, accountId: revenue.id, direction: "CREDIT", amountMinor: 1n },
          ],
        });
      }),
    ).rejects.toSatisfy((err) =>
      /not open in this database transaction/.test(databaseMessage(err)),
    );
    expect(await db.ledgerTransaction.count()).toBe(0);
  });
});

describe("ledger accounts keep their identity", () => {
  it("rejects changing owner, kind or currency, and deleting the account", async () => {
    const { tenant } = await createTenant();
    const other = await createTenant();
    const account = await createLedgerAccount("EARNINGS_PAYABLE", { organizationId: tenant.id });

    const statements = [
      `UPDATE "ledger_accounts" SET "currency" = 'USD' WHERE "id" = '${account.id}'`,
      `UPDATE "ledger_accounts" SET "organization_id" = '${other.tenant.id}' WHERE "id" = '${account.id}'`,
      `UPDATE "ledger_accounts" SET "kind" = 'EARNINGS_PAYABLE' WHERE "id" = '${account.id}'`,
      `UPDATE "ledger_accounts" SET "owner_kind" = 'ORGANIZATION' WHERE "id" = '${account.id}'`,
      `UPDATE "ledger_accounts" SET "mentor_profile_id" = NULL WHERE "id" = '${account.id}'`,
      `UPDATE "ledger_accounts" SET "user_id" = NULL WHERE "id" = '${account.id}'`,
      `DELETE FROM "ledger_accounts" WHERE "id" = '${account.id}'`,
    ];
    for (const sql of statements) {
      await expect(db.$executeRawUnsafe(sql), sql).rejects.toThrow(/not allowed/);
    }
    await expect(
      db.ledgerAccount.update({ where: { id: account.id }, data: { currency: "USD" } }),
    ).rejects.toThrow(/not allowed/);

    const after = await db.ledgerAccount.findUniqueOrThrow({ where: { id: account.id } });
    expect(after).toMatchObject({
      ownerKind: "ORGANIZATION",
      kind: "EARNINGS_PAYABLE",
      currency: "INR",
      organizationId: tenant.id,
    });
  });

  it("rejects a currency code that is not three upper-case letters", async () => {
    await expect(
      db.ledgerAccount.create({
        data: { ownerKind: "PLATFORM", kind: "PLATFORM_REVENUE", currency: "inr" },
      }),
    ).rejects.toThrow();
    await expect(
      db.ledgerAccount.create({
        data: { ownerKind: "PLATFORM", kind: "PLATFORM_REVENUE", currency: "INR" },
      }),
    ).resolves.toBeTruthy();
  });
});
