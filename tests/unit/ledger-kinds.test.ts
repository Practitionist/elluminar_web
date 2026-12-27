import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import type { Prisma } from "@/generated/prisma/client";
import { LedgerTransactionKind } from "@/generated/prisma/enums";
import { postLedgerTransaction } from "@/lib/commerce/ledger";
import { poolRedemptionRecipe } from "@/lib/commerce/ledger-recipes";

describe("the kinds of ledger transaction", () => {
  it("are all in the database's check of their links, which refuses any other", () => {
    // The newest migration that writes the check is the one in force.
    const root = "prisma/migrations";
    const check = readdirSync(root)
      .sort()
      .filter((name) => /^\d/.test(name))
      .map((name) => readFileSync(path.join(root, name, "migration.sql"), "utf8"))
      .flatMap((sql) =>
        [
          ...sql.matchAll(
            /ADD CONSTRAINT "ledger_transactions_links_match_kind" CHECK \(([\s\S]*?)\n\);/g,
          ),
        ].map((match) => match[1]!),
      )
      .at(-1)!;
    const named = [...check.matchAll(/WHEN '([A-Z_]+)'/g)].map((match) => match[1]);
    expect(named.sort()).toEqual(Object.values(LedgerTransactionKind).sort());
    expect(check).toContain("ELSE false");
  });

  it("a redemption is stored with its kind and the link to its cause", async () => {
    const createManyAndReturn = vi.fn(async () => [{ id: "txn" }]);
    const tx = {
      ledgerAccount: { findUnique: async () => ({ id: "account" }) },
      ledgerTransaction: { createManyAndReturn },
      ledgerEntry: { createMany: async () => undefined },
    } as unknown as Prisma.TransactionClient;
    await postLedgerTransaction(tx, {
      kind: "POOL_REDEMPTION",
      idempotencyKey: "pool-redemption:c",
      lines: poolRedemptionRecipe({ sellerOrganizationId: "o", sellerEarningsMinor: 5n }),
      licenseConsumptionId: "c",
    });
    expect(createManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [expect.objectContaining({ kind: "POOL_REDEMPTION", licenseConsumptionId: "c" })],
      }),
    );
  });
});
