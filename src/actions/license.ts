"use server";

import { revalidatePath } from "next/cache";

import { isPlatformAdmin } from "@/lib/auth/roles";
import { APPROVED_BUYER } from "@/lib/auth/tenant-access";
import { writeAudit } from "@/lib/audit";
import { LISTED_WHERE } from "@/lib/catalog-visibility";
import { amountInputToMinor } from "@/lib/commerce/amounts";
import {
  buyerFrom,
  contractDescription,
  STATE_NEEDED_MESSAGE,
} from "@/lib/commerce/billing-details";
import { reverseContractPayment } from "@/lib/commerce/contract-reversal";
import type { InvoiceBlock } from "@/lib/commerce/gst";
import { chargeLine, issueInvoice } from "@/lib/commerce/invoices";
import { chatsChanged } from "@/lib/chat/sync";
import { db } from "@/lib/db";
import { postLedgerTransaction } from "@/lib/commerce/ledger";
import { ledgerKeys, platformChargeRecipe } from "@/lib/commerce/ledger-recipes";
import { getGstRateBps } from "@/lib/commerce/pricing";
import { lockContract } from "@/lib/commerce/proformas";
import { activateLicenseIfPaid } from "@/lib/enterprise/license-funding";
import { requireContractItems, requireItemsOfContract } from "@/lib/enterprise/contract-items";
import { startedEarly, takesMoney } from "@/lib/enterprise/contract-state";
import { endLicensedAccess } from "@/lib/enterprise/licensed-access";
import { activateSeatsOnLicense } from "@/lib/enterprise/roster";
import { formatIstDate } from "@/lib/ist";
import { formatMoney } from "@/lib/money";
import { isUniqueViolationOn } from "@/lib/prisma-error";
import { ActionError, adminActionClient, tenantActionClient } from "@/lib/safe-action";
import {
  activateLicenseSchema,
  confirmLicenseValueSchema,
  createLicenseSchema,
  licenseIdInput,
  recordLicensePaymentSchema,
  reversePaymentSchema,
  setCreditAllowanceSchema,
} from "@/lib/validation/enterprise";

const orgAdminClient = tenantActionClient("contracts.request");

/** Only an approved organization's licence can become active, whoever activates it. */
const APPROVED_ORG = { organization: APPROVED_BUYER };

/** Money that arrives is recorded also for a college that is switched off. Only `APPROVED_ORG` starts anything. */
const PAYING_ORG = {
  basis: "PAID" as const,
  organization: {
    status: { in: ["APPROVED" as const, "SUSPENDED" as const, "CLOSED" as const] },
    buyStatus: { in: ["APPROVED" as const, "SUSPENDED" as const] },
  },
};

/** Why a payment has no invoice, for staff who can put it right and record it again. */
const NO_INVOICE: Record<InvoiceBlock, string> = {
  "supplier-unknown": "Our company details for invoices are not set yet, so this payment would have no invoice.",
  "place-of-supply-unknown": STATE_NEEDED_MESSAGE,
  "tax-setting-changed": "Our GST setting changed just now. Record the payment again.",
};

/** People who accepted before the licence was active get their seats now. Best effort: `/learn` retries. */
async function activateWaitingSeats(licenseId: string) {
  await activateSeatsOnLicense(licenseId).catch((err: unknown) =>
    console.error("[license] seat activation", err),
  );
}

/** The audit line of a licence becoming active, by payment or by override. */
const ACTIVATED = { field: "status", before: "DRAFT", after: "ACTIVE" };

/**
 * What the audit log says about a reason staff typed. Free text can name people and the log is
 * permanent, so the words stay on the licence, where they can be corrected, and the log says where.
 */
const REASON_IN_NOTES = { field: "reason", after: "IN_LICENSE_NOTES" };
const REASON_IN_OVERRIDE = { field: "reason", after: "IN_ACTIVATION_OVERRIDE_REASON" };

/** Members act as themselves; platform staff may act without belonging to the organization. */
const actorKindOf = (ctx: { membership: unknown }) =>
  ctx.membership ? ("USER" as const) : ("ADMIN" as const);

/** Ending a licence or booking its payment takes more round trips than Prisma's 5 s default allows. */
const LICENSE_TX_OPTIONS = { timeout: 15_000, maxWait: 5_000 };

/**
 * Creates a license as DRAFT. The value entered here is the buyer's proposal. The licence
 * activates when captured payments reach the value platform staff confirmed, or when staff
 * override that with a reason.
 */
export const createLicense = orgAdminClient
  .inputSchema(createLicenseSchema)
  .action(async ({ parsedInput, ctx }) => {
    if (parsedInput.kind === "PROGRAM") {
      const program = await db.program.findFirst({
        where: { id: parsedInput.programId, organizationId: ctx.tenant.id },
        select: { id: true },
      });
      if (!program) {
        throw new ActionError("Program not found in this organisation.");
      }
    }
    // A seat on this license lazily enrolls into every course in scope, so the
    // scope may only name what the org could pick from the form: published
    // marketplace courses. Anything else would be a way into a private course.
    if (parsedInput.kind === "CATALOG" && parsedInput.catalogCourseIds.length > 0) {
      const courseIds = [...new Set(parsedInput.catalogCourseIds)];
      const listed = await db.course.count({
        where: { id: { in: courseIds }, product: LISTED_WHERE },
      });
      if (listed !== courseIds.length) {
        throw new ActionError("One of the selected courses isn't available.");
      }
    }

    const license = await db.$transaction(async (tx) => {
      if (parsedInput.kind !== "CREDIT_POOL") {
        await requireContractItems(tx, {
          organizationId: ctx.tenant.id,
          programId: parsedInput.kind === "PROGRAM" ? parsedInput.programId : null,
          courseIds: parsedInput.kind === "CATALOG" ? parsedInput.catalogCourseIds : [],
        });
      }
      const created = await tx.license.create({
        data: {
          organizationId: ctx.tenant.id,
          kind: parsedInput.kind,
          programId: parsedInput.kind === "PROGRAM" ? parsedInput.programId : null,
          seats: parsedInput.kind === "CREDIT_POOL" ? 0 : parsedInput.seats,
          startsAt: parsedInput.startsAt,
          endsAt: parsedInput.endsAt,
          contractRef: parsedInput.contractRef,
          contractValueMinor:
            parsedInput.contractValueRupees != null
              ? amountInputToMinor(parsedInput.contractValueRupees)
              : null,
          // No courses chosen means the whole public catalog, as far as a contract may include it.
          scopeAll: parsedInput.kind === "CATALOG" && parsedInput.catalogCourseIds.length === 0,
          scopeItems:
            parsedInput.kind === "CATALOG" && parsedInput.catalogCourseIds.length > 0
              ? {
                  create: [...new Set(parsedInput.catalogCourseIds)].map((courseId) => ({ courseId })),
                }
              : undefined,
          notes: parsedInput.notes,
        },
      });
      await writeAudit(tx, {
        actorId: ctx.session.user.id,
        actorKind: "USER",
        organizationId: ctx.tenant.id,
        action: "license.created",
        entityType: "License",
        entityId: created.id,
        changes: [
          { field: "kind", after: created.kind },
          { field: "seats", after: String(created.seats) },
        ],
      });
      return created;
    });

    revalidatePath(`/org/${ctx.tenant.slug}/licenses`);
    return { licenseId: license.id };
  });

/**
 * Ends a contract at once, by the organization or by platform staff: nobody new can start, and what it paid for
 * ends (`endLicensedAccess`). An unpaid proforma is withdrawn with it, unless students had
 * started before the payment: that debt stays, and only platform staff can cancel such a contract.
 */
export const cancelLicense = orgAdminClient
  .inputSchema(licenseIdInput)
  .action(async ({ parsedInput, ctx }) => {
    await db.$transaction(async (tx) => {
      const cancelled = await tx.license.updateMany({
        where: {
          id: parsedInput.licenseId,
          organizationId: ctx.tenant.id,
          status: { in: ["DRAFT", "ACTIVE"] },
        },
        data: { status: "CANCELLED" },
      });
      if (cancelled.count !== 1) {
        throw new ActionError("License not found, or already cancelled or expired.");
      }
      const contract = await lockContract(tx, parsedInput.licenseId);
      const debt = startedEarly(contract) && contract.owedMinor > 0n;
      if (debt && !isPlatformAdmin(ctx.session.user.role)) {
        throw new ActionError(
          "People started on this contract before it was paid, so only we can cancel it. Please contact us.",
        );
      }
      // What was used before it was paid is still owed, so its proforma stays open and staff keep hearing of it.
      if (!debt && contract.owedMinor > 0n) {
        await tx.proforma.updateMany({
          where: { licenseId: parsedInput.licenseId, cancelledAt: null },
          data: { cancelledAt: new Date() },
        });
      }
      await writeAudit(tx, {
        actorId: ctx.session.user.id,
        actorKind: actorKindOf(ctx),
        organizationId: ctx.tenant.id,
        action: "license.cancelled",
        entityType: "License",
        entityId: parsedInput.licenseId,
        changes: [{ field: "status", after: "CANCELLED" }],
      });
      await endLicensedAccess(tx, { licenseId: parsedInput.licenseId }, "LICENSE_ENDED");
    }, LICENSE_TX_OPTIONS);
    chatsChanged({ all: true });
    revalidatePath(`/org/${ctx.tenant.slug}/licenses`);
    revalidatePath("/admin/licenses", "layout");
    return { ok: true };
  });

/**
 * Platform admin: record a contract payment and issue its invoice. A DRAFT licence activates once the confirmed
 * value is settled. Income tax that the buyer deducted (TDS) settles the contract and is on the invoice, but is
 * kept apart from the money received.
 */
export const recordLicensePayment = adminActionClient
  .inputSchema(recordLicensePaymentSchema)
  .action(async ({ parsedInput, ctx }) => {
    const license = await db.license.findUnique({
      where: { id: parsedInput.licenseId },
      include: { organization: true },
    });
    if (!license) throw new ActionError("License not found.");

    const amountMinor = amountInputToMinor(parsedInput.amountRupees);
    const taxDeductedMinor = amountInputToMinor(parsedInput.taxDeductedRupees);
    const settledNow = amountMinor + taxDeductedMinor;
    // The bank reference is the idempotency key: Payment is unique on
    // (provider, providerPaymentRef), so a double submit is rejected instead of
    // booking the contract revenue twice.
    const ref = parsedInput.reference;
    const gstRateBps = await getGstRateBps();

    const activated = await db.$transaction(async (tx) => {
      // First statement on purpose: it takes the licence's row lock, so a
      // cancellation racing this payment waits for it.
      const open = await tx.license.updateMany({
        where: { id: license.id, ...PAYING_ORG },
        data: { updatedAt: new Date() },
      });
      if (open.count !== 1) {
        throw new ActionError(
          license.basis === "TRIAL"
            ? "A free trial takes no payment. Make a contract for what they buy."
            : "Approve the organisation first; its license can't take a payment.",
        );
      }
      // Read again under the lock: the value, the billing details or another payment may have changed.
      const contract = await lockContract(tx, license.id);
      const payment = await tx.payment
        .create({
          data: {
            licenseId: license.id,
            provider: "MANUAL",
            providerPaymentRef: ref,
            amountMinor,
            taxDeductedMinor,
            currency: license.currency,
            status: "CAPTURED",
            capturedAt: new Date(),
          },
        })
        .catch((err) => {
          if (isUniqueViolationOn(err, "providerPaymentRef")) {
            throw new ActionError("A payment with this reference has already been recorded.");
          }
          throw err;
        });
      // After the row, so that a transfer recorded twice is called that. Throwing takes the row back.
      const over = !takesMoney(contract);
      if (over && !parsedInput.acceptExcess) {
        throw new ActionError(
          "This contract is over and nothing is owed on it, so it takes no payment by itself. If the money really arrived, tick the box and record it again.",
        );
      }
      if (
        contract.confirmedValueMinor !== null &&
        settledNow > contract.owedMinor &&
        !parsedInput.acceptExcess
      ) {
        throw new ActionError(
          `This is more than the ${formatMoney(contract.owedMinor, license.currency)} left to pay on this contract. Check the amount. If that much really arrived, tick the box and record it again.`,
        );
      }
      // Contract money is platform revenue with any GST inside it, as every price is.
      await postLedgerTransaction(tx, {
        kind: "CONTRACT_PAYMENT",
        idempotencyKey: ledgerKeys.licensePayment(payment.id),
        currency: license.currency,
        lines: platformChargeRecipe({ amountMinor, taxDeductedMinor, gstRateBps }),
        paymentId: payment.id,
        createdById: ctx.session.user.id,
        memo: `Organisation contract: ${license.organization.displayName} (${license.kind})`,
      });
      const invoice = await issueInvoice(tx, {
        target: { licenseId: license.id },
        paymentId: payment.id,
        currency: license.currency,
        buyer: buyerFrom(contract.organization),
        purchaseOrderRef: contract.purchaseOrderRef,
        lines: [chargeLine(contractDescription(contract), settledNow, gstRateBps)],
      });
      // Nothing issues it later, so a payment without its invoice is not booked at all.
      if ("blocked" in invoice) throw new ActionError(NO_INVOICE[invoice.blocked]);
      const becameActive = await activateLicenseIfPaid(tx, license.id);
      await writeAudit(tx, {
        actorId: ctx.session.user.id,
        actorKind: "ADMIN",
        organizationId: license.organizationId,
        action: "license.payment.recorded",
        entityType: "License",
        entityId: license.id,
        changes: [
          { field: "amountMinor", after: amountMinor.toString() },
          ...(taxDeductedMinor > 0n
            ? [{ field: "taxDeductedMinor", after: taxDeductedMinor.toString() }]
            : []),
          { field: "paymentId", after: payment.id },
          ...(becameActive ? [ACTIVATED] : []),
        ],
      });
      return becameActive;
    }, LICENSE_TX_OPTIONS);
    if (activated) await activateWaitingSeats(license.id);

    revalidatePath("/admin/licenses", "layout");
    return { ok: true, activated };
  });

/**
 * Platform admin: take back a payment recorded by mistake (a wrong amount or contract, or money that never came).
 * The row stays, marked and with the reason; the books and the invoice are reversed, and the contract stands as if it
 * had not been paid. Its bank reference can be used again.
 */
export const reverseLicensePayment = adminActionClient
  .inputSchema(reversePaymentSchema)
  .action(async ({ parsedInput, ctx }) => {
    const { outcome } = await db.$transaction(async (tx) => {
      const reversed = await reverseContractPayment(tx, {
        ...parsedInput,
        staffUserId: ctx.session.user.id,
      });
      await writeAudit(tx, {
        actorId: ctx.session.user.id,
        actorKind: "ADMIN",
        organizationId: reversed.organizationId,
        action: "license.payment.reversed",
        entityType: "License",
        entityId: reversed.licenseId,
        changes: [
          { field: "paymentId", after: parsedInput.paymentId },
          { field: "amountMinor", before: reversed.amountMinor.toString() },
          { field: "contract", after: reversed.outcome },
          { field: "reason", after: "IN_REVERSAL_REASON" },
        ],
      });
      return reversed;
    }, LICENSE_TX_OPTIONS);
    revalidatePath("/admin/licenses", "layout");
    return { outcome };
  });

/**
 * Platform admin: state what the contract is worth. This, not the figure the buyer typed, is what
 * captured payments must reach. Confirming a value already paid activates the licence.
 */
export const confirmLicenseValue = adminActionClient
  .inputSchema(confirmLicenseValueSchema)
  .action(async ({ parsedInput, ctx }) => {
    const confirmedValueMinor = amountInputToMinor(parsedInput.valueRupees);
    const activated = await db.$transaction(async (tx) => {
      const before = await tx.license.findUnique({ where: { id: parsedInput.licenseId } });
      const { count } = await tx.license.updateMany({
        where: {
          id: parsedInput.licenseId,
          status: "DRAFT",
          confirmedValueMinor: before?.confirmedValueMinor ?? null,
        },
        data: { confirmedValueMinor },
      });
      if (!before || count !== 1) throw new ActionError("License not found or no longer a draft.");
      await requireItemsOfContract(tx, before.id);
      if ((await lockContract(tx, before.id)).openProforma) {
        throw new ActionError(
          "The organisation already has a proforma for the old value. Withdraw it first, then confirm the new value and issue another.",
        );
      }
      const becameActive = await activateLicenseIfPaid(tx, before.id);
      await writeAudit(tx, {
        actorId: ctx.session.user.id,
        actorKind: "ADMIN",
        organizationId: before.organizationId,
        action: "license.value.confirmed",
        entityType: "License",
        entityId: before.id,
        changes: [
          {
            field: "confirmedValueMinor",
            before: before.confirmedValueMinor?.toString(),
            after: confirmedValueMinor.toString(),
          },
          ...(becameActive ? [ACTIVATED] : []),
        ],
      });
      return becameActive;
    });
    if (activated) await activateWaitingSeats(parsedInput.licenseId);
    revalidatePath("/admin/licenses", "layout");
    return { ok: true, activated };
  });

/**
 * Platform admin: how much a credit pool may spend on top of the money received for it, for example
 * while a purchase order is being paid. Every other rupee a pool spends has been captured first.
 */
export const setLicenseCreditAllowance = adminActionClient
  .inputSchema(setCreditAllowanceSchema)
  .action(async ({ parsedInput, ctx }) => {
    const creditAllowanceMinor = amountInputToMinor(parsedInput.allowanceRupees);
    await db.$transaction(async (tx) => {
      const before = await tx.license.findFirst({
        where: { id: parsedInput.licenseId, kind: "CREDIT_POOL" },
      });
      const { count } = await tx.license.updateMany({
        where: {
          id: parsedInput.licenseId,
          kind: "CREDIT_POOL",
          status: { in: ["DRAFT", "ACTIVE"] },
          creditAllowanceMinor: before?.creditAllowanceMinor,
          notes: before?.notes ?? null,
        },
        data: {
          creditAllowanceMinor,
          notes: [
            before?.notes,
            `Credit allowance set on ${formatIstDate(new Date())}: ${parsedInput.reason}`,
          ]
            .filter(Boolean)
            .join("\n"),
        },
      });
      if (!before || count !== 1) throw new ActionError("Credit pool not found or already ended.");
      await writeAudit(tx, {
        actorId: ctx.session.user.id,
        actorKind: "ADMIN",
        organizationId: before.organizationId,
        action: "license.credit_allowance.set",
        entityType: "License",
        entityId: before.id,
        changes: [
          {
            field: "creditAllowanceMinor",
            before: before.creditAllowanceMinor.toString(),
            after: creditAllowanceMinor.toString(),
          },
          REASON_IN_NOTES,
        ],
      });
    });
    revalidatePath("/admin/licenses", "layout");
    return { ok: true };
  });

/**
 * Platform admin: let the students start before the contract is paid, with a recorded reason. The payment is then
 * due on the date of the open proforma, so there is always a value, a document and a date to hold the buyer to.
 */
export const activateLicense = adminActionClient
  .inputSchema(activateLicenseSchema)
  .action(async ({ parsedInput, ctx }) => {
    await db.$transaction(async (tx) => {
      const { openProforma } = await lockContract(tx, parsedInput.licenseId);
      if (!openProforma || openProforma.dueAt < new Date()) {
        throw new ActionError(
          openProforma
            ? "The due date of its proforma has passed. Issue a new version with a later date first."
            : "Issue a proforma first: its due date says when this contract must be paid.",
        );
      }
      // DRAFT is the only state a pilot activation starts from. An unconditional
      // write would also revive a CANCELLED or EXPIRED license.
      const [license] = await tx.license.updateManyAndReturn({
        where: { id: parsedInput.licenseId, status: "DRAFT", ...APPROVED_ORG },
        data: {
          status: "ACTIVE",
          activatedAt: new Date(),
          activationOverrideReason: parsedInput.reason,
        },
        select: { id: true, organizationId: true },
      });
      if (!license) {
        throw new ActionError(
          "License not found, no longer a draft, or its organisation isn't approved.",
        );
      }
      await requireItemsOfContract(tx, license.id);
      await writeAudit(tx, {
        actorId: ctx.session.user.id,
        actorKind: "ADMIN",
        organizationId: license.organizationId,
        action: "license.activated_without_payment",
        entityType: "License",
        entityId: license.id,
        changes: [
          ACTIVATED,
          REASON_IN_OVERRIDE,
          { field: "paymentDueAt", after: openProforma.dueAt.toISOString() },
        ],
      });
    });
    await activateWaitingSeats(parsedInput.licenseId);
    revalidatePath("/admin/licenses", "layout");
    return { ok: true };
  });
