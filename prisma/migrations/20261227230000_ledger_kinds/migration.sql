-- Every ledger row says what it is about: contract payments and credit-pool redemptions stop being a plain SALE, a
-- redemption is linked to its cause, and each kind must have its own links (issue #113, step 1).
-- `prisma migrate diff` generated the statements marked "generated"; the rest is written by hand.

-- ─── 1. The kinds ────────────────────────────────────────────────────────────────────────────────
-- Postgres cannot remove an enum value, so the type is replaced. MENTOR_FEE_REVERSAL and PAYOUT_REVERSAL go: no code
-- ever posted one, and a row that has one stops this migration. What compares the column with the old type goes first.
DROP INDEX "ledger_transactions_one_mentor_fee_per_review_key";
ALTER TABLE "ledger_transactions" DROP CONSTRAINT "ledger_transactions_mentor_fee_has_review";

ALTER TYPE "LedgerTransactionKind" RENAME TO "LedgerTransactionKind_old";
CREATE TYPE "LedgerTransactionKind" AS ENUM ('SALE', 'CONTRACT_PAYMENT', 'CONTRACT_PAYMENT_REVERSAL', 'POOL_REDEMPTION', 'SUBSCRIPTION_SALE', 'REFUND', 'CHARGEBACK', 'MENTOR_FEE', 'PAYOUT', 'ADJUSTMENT');

-- generated
ALTER TABLE "ledger_transactions" ADD COLUMN     "license_consumption_id" UUID;

-- Rows posted before today take their right kind and link from their key, which only one recipe writes. This rewrites
-- the table as it changes the type, so the append-only triggers stay on and never see an UPDATE. A key that names no
-- redemption stops the migration at the foreign key below.
ALTER TABLE "ledger_transactions"
  ALTER COLUMN "kind" TYPE "LedgerTransactionKind" USING (
    CASE
      WHEN "kind"::text = 'SALE' AND "idempotency_key" LIKE 'license-payment:%' THEN 'CONTRACT_PAYMENT'
      WHEN "kind"::text = 'SALE' AND "idempotency_key" LIKE 'pool-redemption:%' THEN 'POOL_REDEMPTION'
      WHEN "kind"::text = 'ADJUSTMENT' AND "idempotency_key" LIKE 'license-payment-reversed:%' THEN 'CONTRACT_PAYMENT_REVERSAL'
      ELSE "kind"::text
    END::"LedgerTransactionKind"
  ),
  ALTER COLUMN "license_consumption_id" TYPE UUID USING (
    CASE
      WHEN "kind"::text = 'SALE' AND "idempotency_key" LIKE 'pool-redemption:%' THEN split_part("idempotency_key", ':', 2)::uuid
    END
  );

DROP TYPE "LedgerTransactionKind_old";

CREATE UNIQUE INDEX "ledger_transactions_one_mentor_fee_per_review_key" ON "ledger_transactions"("project_review_id") WHERE (kind = 'MENTOR_FEE');

-- generated
CREATE UNIQUE INDEX "ledger_transactions_license_consumption_id_key" ON "ledger_transactions"("license_consumption_id");

-- generated
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_license_consumption_id_fkey" FOREIGN KEY ("license_consumption_id") REFERENCES "license_consumptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─── 2. Which links each kind has ────────────────────────────────────────────────────────────────
-- First what it must name, then what it must not. An ADJUSTMENT stays open to later corrections, but it never names a
-- review or a redemption. A kind that is not listed is refused, so a new one has to be added here.
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_links_match_kind" CHECK (
  CASE "kind"
    WHEN 'SALE' THEN
      num_nulls("payment_id", "order_item_id") = 0 AND
      num_nonnulls("refund_id", "dispute_id", "payout_id", "subscription_id", "project_instance_id", "project_review_id", "license_consumption_id") = 0
    WHEN 'CONTRACT_PAYMENT' THEN
      "payment_id" IS NOT NULL AND
      num_nonnulls("order_item_id", "refund_id", "dispute_id", "payout_id", "subscription_id", "project_instance_id", "project_review_id", "license_consumption_id") = 0
    WHEN 'CONTRACT_PAYMENT_REVERSAL' THEN
      "payment_id" IS NOT NULL AND
      num_nonnulls("order_item_id", "refund_id", "dispute_id", "payout_id", "subscription_id", "project_instance_id", "project_review_id", "license_consumption_id") = 0
    -- A project taken from the pool names its run too.
    WHEN 'POOL_REDEMPTION' THEN
      "license_consumption_id" IS NOT NULL AND
      num_nonnulls("payment_id", "order_item_id", "refund_id", "dispute_id", "payout_id", "subscription_id", "project_review_id") = 0
    WHEN 'SUBSCRIPTION_SALE' THEN
      num_nulls("payment_id", "subscription_id") = 0 AND
      num_nonnulls("order_item_id", "refund_id", "dispute_id", "payout_id", "project_instance_id", "project_review_id", "license_consumption_id") = 0
    WHEN 'REFUND' THEN
      num_nulls("payment_id", "order_item_id", "refund_id") = 0 AND
      num_nonnulls("dispute_id", "payout_id", "subscription_id", "project_instance_id", "project_review_id", "license_consumption_id") = 0
    -- It takes back either an order item or a subscription charge.
    WHEN 'CHARGEBACK' THEN
      num_nulls("payment_id", "dispute_id") = 0 AND
      num_nonnulls("order_item_id", "subscription_id") = 1 AND
      num_nonnulls("refund_id", "payout_id", "project_instance_id", "project_review_id", "license_consumption_id") = 0
    WHEN 'MENTOR_FEE' THEN
      num_nulls("project_review_id", "project_instance_id") = 0 AND
      num_nonnulls("payment_id", "order_item_id", "refund_id", "dispute_id", "payout_id", "subscription_id", "license_consumption_id") = 0
    WHEN 'PAYOUT' THEN
      "payout_id" IS NOT NULL AND
      num_nonnulls("payment_id", "order_item_id", "refund_id", "dispute_id", "subscription_id", "project_instance_id", "project_review_id", "license_consumption_id") = 0
    WHEN 'ADJUSTMENT' THEN
      ("refund_id" IS NULL OR "order_item_id" IS NOT NULL) AND
      num_nonnulls("project_review_id", "license_consumption_id") = 0
    ELSE false
  END
);
