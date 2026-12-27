import { Prisma } from "@/generated/prisma/client";

/**
 * Unique-violation introspection for Prisma 7 with a driver adapter.
 *
 * Prisma 7 with @prisma/adapter-pg does not populate `meta.target`, the field the error
 * reference still documents. What a P2002 carries instead, at
 * `meta.driverAdapterError.cause.constraint`, depends on the adapter version:
 *
 *   - from 7.10: `{ index }`, the name of the violated index, whenever Postgres reports one;
 *   - before that: `{ fields }`, the database column names (quote-wrapped when Postgres needs
 *     quotes), parsed from the error's DETAIL line;
 *   - `undefined` when the driver reported neither, so absence of detail must not be read as
 *     "different constraint".
 *
 * Prisma's own index names contain their columns. Hand-written partial indexes and names cut at
 * Postgres' 63 characters do not, so those are listed in `INDEX_COLUMNS`.
 */

/**
 * Columns of each unique index whose name does not spell them out.
 * `tests/unit/prisma-error.test.ts` reads the migrations and fails when one is missing.
 */
const INDEX_COLUMNS: Record<string, string[]> = {
  carts_one_active_per_user_key: ["user_id"],
  content_changes_one_open_per_course_key: ["course_id"],
  content_changes_one_open_per_organization_key: ["organization_id"],
  content_changes_one_open_per_project_key: ["project_id"],
  credentials_one_per_course_key: ["user_id", "course_id"],
  credentials_one_per_program_enrollment_key: ["program_enrollment_id"],
  credentials_one_per_project_run_key: ["project_run_id"],
  enrollment_grants_open_license_key: ["enrollment_id", "license_id"],
  enrollment_grants_open_order_item_key: ["order_item_id"],
  enrollment_grants_open_program_key: ["enrollment_id", "program_enrollment_id"],
  enrollment_grants_open_subscription_key: ["enrollment_id", "subscription_id"],
  enrollment_grants_open_unreferenced_key: ["enrollment_id", "source"],
  invitations_pending_per_org_email_key: ["organization_id", "email"],
  invoices_credit_per_dispute_key: ["dispute_id"],
  invoices_credit_per_refund_key: ["refund_id"],
  invoices_credit_per_reversal_key: ["payment_id"],
  invoices_one_per_order_key: ["order_id"],
  invoices_one_per_payment_key: ["payment_id"],
  ledger_accounts_mentor_key: ["mentor_profile_id", "kind", "currency"],
  ledger_accounts_organization_key: ["organization_id", "kind", "currency"],
  ledger_accounts_platform_key: ["kind", "currency"],
  ledger_accounts_user_key: ["user_id", "kind", "currency"],
  ledger_transactions_one_mentor_fee_per_review_key: ["project_review_id"],
  license_seats_invited_email_key: ["license_id", "invite_email"],
  live_sessions_call_replaced_once_key: ["project_run_id", "purpose", "replaces_session_id"],
  live_sessions_one_first_call_key: ["project_run_id", "purpose"],
  live_sessions_one_planned_call_key: ["project_run_id", "purpose"],
  mentor_assignments_one_active_primary_key: ["project_run_id"],
  licenses_one_running_trial_key: ["organization_id"],
  organizations_one_platform_key: ["is_platform"],
  outbox_emails_one_per_interest_key: ["kind", "about_id", "about_at"],
  payout_items_one_live_per_entry_key: ["ledger_entry_id"],
  prices_one_active_key: [
    "product_id",
    "cohort_id",
    "currency",
    "region",
    "interval",
    "mentor_level",
  ],
  privacy_requests_one_open_key: ["user_id", "kind"],
  proformas_one_open_per_license_key: ["license_id"],
  product_interests_one_per_email_key: ["email", "product_id", "cohort_id"],
  product_interests_one_per_user_key: ["user_id", "product_id", "cohort_id"],
  project_day_credits_one_extension_key: ["project_run_id"],
  project_day_credits_time_to_fix_once_key: ["project_review_id"],
  project_day_credits_wait_once_key: ["project_run_id", "reason", "from_day"],
  project_versions_one_open_key: ["project_id"],
  project_runs_one_per_order_item_key: ["order_item_id"],
  project_runs_one_per_program_project_key: ["program_enrollment_id", "project_id"],
  project_reviews_one_defense_per_call_key: ["live_session_id"],
  project_reviews_one_original_verdict_key: ["project_run_id", "kind"],
  project_reviews_second_marked_once_key: ["project_run_id", "kind", "second_mark_of_id"],
  project_reviews_superseded_once_key: ["project_run_id", "kind", "supersedes_review_id"],
  refunds_open_per_order_item_key: ["order_item_id"],
  subscription_credits_subscription_id_credit_type_period_sta_key: [
    "subscription_id",
    "credit_type",
    "period_start",
  ],
  subscriptions_one_live_per_user_key: ["user_id"],
};

type DriverConstraint = { fields?: string[]; index?: string } | undefined;

function isP2002(err: unknown): err is Prisma.PrismaClientKnownRequestError {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

/**
 * Columns named by a P2002, normalized (quotes stripped), or `null` when the
 * driver did not say which constraint was hit.
 */
export function uniqueViolationColumns(err: unknown): string[] | null {
  if (!isP2002(err)) return null;
  const meta = err.meta as
    | {
        target?: string | string[];
        driverAdapterError?: { cause?: { constraint?: DriverConstraint } };
      }
    | undefined;

  const constraint = meta?.driverAdapterError?.cause?.constraint;
  const fromAdapter =
    constraint?.fields ??
    (constraint?.index ? (INDEX_COLUMNS[constraint.index] ?? [constraint.index]) : undefined);
  // Non-adapter engines (and older Prisma) still populate meta.target.
  const fromTarget = meta?.target
    ? Array.isArray(meta.target)
      ? meta.target
      : [meta.target]
    : undefined;

  const source = fromAdapter ?? fromTarget;
  if (!source) return null;
  const columns = source.map((c) => c.replaceAll('"', "").trim()).filter(Boolean);
  return columns.length > 0 ? columns : null;
}

/** P2003 — a foreign key constraint rejected the write. */
export function isForeignKeyViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003";
}

/**
 * True when `err` is a unique violation involving every one of `columns`.
 *
 * When the driver reports no column detail we fall back to the bare P2002 code
 * rather than skipping the caller's recovery path — matching the convention in
 * `credentials/issue.ts` and `enterprise/credit.ts`, and failing toward the
 * retry the caller wrote instead of a masked "something went wrong".
 */
export function isUniqueViolationOn(err: unknown, ...columns: string[]): boolean {
  if (!isP2002(err)) return false;
  const found = uniqueViolationColumns(err)?.map(toSnakeCase);
  if (found === undefined) return true;
  // `index` form gives one constraint name containing the column names.
  return columns.map(toSnakeCase).every((c) => found.some((f) => f === c || f.includes(c)));
}

/**
 * Postgres reports mapped column names (`provider_payment_ref`); callers pass Prisma field names
 * (`providerPaymentRef`). Both sides are compared in snake_case.
 */
function toSnakeCase(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
}
