-- What a price was is evidence for the lowest price of the last 30 days (ADR 0026), so a row is final once written.
-- `record_price_periods` only inserts. No table or function is added, so there is no row-level security or revoke to write.

-- ─── Hand-written invariants ─────────────────────────────────────────────────────────────────────

CREATE TRIGGER "price_periods_immutable"
  BEFORE UPDATE OR DELETE ON "price_periods"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER "price_periods_no_truncate"
  BEFORE TRUNCATE ON "price_periods"
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();
