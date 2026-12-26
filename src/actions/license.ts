"use server";

import { revalidatePath } from "next/cache";

import { writeAudit } from "@/lib/audit";
import { LISTED_WHERE } from "@/lib/catalog-visibility";
import { amountInputToMinor } from "@/lib/commerce/amounts";
import { chargeLine, issueInvoice } from "@/lib/commerce/invoices";
import { db } from "@/lib/db";
import { postLedgerTransaction } from "@/lib/commerce/ledger";
import { ledgerKeys, platformChargeRecipe } from "@/lib/commerce/ledger-recipes";
import { getGstRateBps } from "@/lib/commerce/pricing";
import { activateLicenseIfPaid } from "@/lib/enterprise/license-funding";
import { endLicensedAccess } from "@/lib/enterprise/licensed-access";
import { activateSeatsOnLicense } from "@/lib/enterprise/roster";
import { formatIstDate } from "@/lib/ist";
import { isUniqueViolationOn } from "@/lib/prisma-error";
import { ActionError, adminActionClient, orgActionClient } from "@/lib/safe-action";
import {
  activateLicenseSchema,
  confirmLicenseValueSchema,
  createLicenseSchema,
  licenseIdInput,
  recordLicensePaymentSchema,
  setCreditAllowanceSchema,
} from "@/lib/validation/enterprise";

const orgAdminClient = orgActionClient(["OWNER", "ADMIN"], { requireApproved: true });

/** Only an approved organization's licence can become active, whoever activates it. */
const APPROVED_ORG = { organization: { status: "APPROVED" as const } };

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
        where: { id: { in: courseIds }, ...LISTED_WHERE },
      });
      if (listed !== courseIds.length) {
        throw new ActionError("One of the selected courses isn't available.");
      }
    }

    const license = await db.$transaction(async (tx) => {
      const created = await tx.orgLicense.create({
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
          // No courses chosen means the whole public catalog.
          scopeAll: parsedInput.kind === "CATALOG" && parsedInput.catalogCourseIds.length === 0,
          scopeItems:
            parsedInput.kind === "CATALOG" && parsedInput.catalogCourseIds.length > 0
              ? {
                  create: [...new Set(parsedInput.catalogCourseIds)].map((courseId) => ({
                    organizationId: ctx.tenant.id,
                    courseId,
                  })),
                }
              : undefined,
          notes: parsedInput.notes,
        },
      });
      await writeAudit(tx, {
        actorUserId: ctx.session.user.id,
        actorKind: "USER",
        organizationId: ctx.tenant.id,
        action: "license.created",
        entityType: "OrgLicense",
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

export const cancelLicense = orgAdminClient
  .inputSchema(licenseIdInput)
  .action(async ({ parsedInput, ctx }) => {
    await db.$transaction(async (tx) => {
      const cancelled = await tx.orgLicense.updateMany({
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
      await writeAudit(tx, {
        actorUserId: ctx.session.user.id,
        actorKind: "USER",
        organizationId: ctx.tenant.id,
        action: "license.cancelled",
        entityType: "OrgLicense",
        entityId: parsedInput.licenseId,
        changes: [{ field: "status", after: "CANCELLED" }],
      });
      await endLicensedAccess(tx, { orgLicenseId: parsedInput.licenseId }, "LICENSE_ENDED");
    }, LICENSE_TX_OPTIONS);
    revalidatePath(`/org/${ctx.tenant.slug}/licenses`);
    return { ok: true };
  });

/** Platform admin: record a contract payment. A DRAFT licence activates once the confirmed value is paid. */
export const recordLicensePayment = adminActionClient
  .inputSchema(recordLicensePaymentSchema)
  .action(async ({ parsedInput, ctx }) => {
    const license = await db.orgLicense.findUnique({
      where: { id: parsedInput.licenseId },
      include: { organization: true },
    });
    if (!license) throw new ActionError("License not found.");

    const amountMinor = amountInputToMinor(parsedInput.amountRupees);
    // The bank reference is the idempotency key: Payment is unique on
    // (provider, providerPaymentRef), so a double submit is rejected instead of
    // booking the contract revenue twice.
    const ref = parsedInput.reference;
    const gstRateBps = await getGstRateBps();

    const activated = await db.$transaction(async (tx) => {
      // First statement on purpose: it takes the licence's row lock, so a
      // cancellation racing this payment waits for it, and a licence already
      // cancelled or expired takes no money.
      const open = await tx.orgLicense.updateMany({
        where: { id: license.id, status: { in: ["DRAFT", "ACTIVE"] }, ...APPROVED_ORG },
        data: { updatedAt: new Date() },
      });
      if (open.count !== 1) {
        throw new ActionError(
          license.organization.status === "APPROVED"
            ? "This license is cancelled or expired; it can't take a payment."
            : "Approve the organisation first; its license can't take a payment.",
        );
      }
      const payment = await tx.payment
        .create({
          data: {
            orgLicenseId: license.id,
            provider: "MANUAL",
            providerPaymentRef: ref,
            amountMinor,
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
      // Contract money is platform revenue with any GST inside it, as every price is.
      await postLedgerTransaction(tx, {
        kind: "SALE",
        idempotencyKey: ledgerKeys.licensePayment(payment.id),
        currency: license.currency,
        lines: platformChargeRecipe({ amountMinor, gstRateBps }),
        paymentId: payment.id,
        createdById: ctx.session.user.id,
        memo: `Organisation contract: ${license.organization.displayName} (${license.kind})`,
      });
      await issueInvoice(tx, {
        target: { orgLicenseId: license.id },
        paymentId: payment.id,
        currency: license.currency,
        buyer: {
          name: license.organization.displayName,
          address: null,
          gstin: license.organization.gstin,
          stateCode: license.organization.stateCode ?? license.organization.gstin?.slice(0, 2) ?? null,
        },
        lines: [
          chargeLine(
            `Organisation licence (${license.kind.toLowerCase().replace("_", " ")})`,
            amountMinor,
            gstRateBps,
          ),
        ],
      });
      const becameActive = await activateLicenseIfPaid(tx, license.id);
      await writeAudit(tx, {
        actorUserId: ctx.session.user.id,
        actorKind: "ADMIN",
        organizationId: license.organizationId,
        action: "license.payment.recorded",
        entityType: "OrgLicense",
        entityId: license.id,
        changes: [
          { field: "amountMinor", after: amountMinor.toString() },
          { field: "paymentId", after: payment.id },
          ...(becameActive ? [ACTIVATED] : []),
        ],
      });
      return becameActive;
    }, LICENSE_TX_OPTIONS);
    if (activated) await activateWaitingSeats(license.id);

    revalidatePath("/admin/licenses");
    return { ok: true, activated };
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
      const before = await tx.orgLicense.findUnique({ where: { id: parsedInput.licenseId } });
      const { count } = await tx.orgLicense.updateMany({
        where: {
          id: parsedInput.licenseId,
          status: "DRAFT",
          confirmedValueMinor: before?.confirmedValueMinor ?? null,
        },
        data: { confirmedValueMinor },
      });
      if (!before || count !== 1) throw new ActionError("License not found or no longer a draft.");
      const becameActive = await activateLicenseIfPaid(tx, before.id);
      await writeAudit(tx, {
        actorUserId: ctx.session.user.id,
        actorKind: "ADMIN",
        organizationId: before.organizationId,
        action: "license.value.confirmed",
        entityType: "OrgLicense",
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
    revalidatePath("/admin/licenses");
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
      const before = await tx.orgLicense.findFirst({
        where: { id: parsedInput.licenseId, kind: "CREDIT_POOL" },
      });
      const { count } = await tx.orgLicense.updateMany({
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
        actorUserId: ctx.session.user.id,
        actorKind: "ADMIN",
        organizationId: before.organizationId,
        action: "license.credit_allowance.set",
        entityType: "OrgLicense",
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
    revalidatePath("/admin/licenses");
    return { ok: true };
  });

/** Platform admin: activate before the contract is paid (a pilot), with a recorded reason. */
export const activateLicense = adminActionClient
  .inputSchema(activateLicenseSchema)
  .action(async ({ parsedInput, ctx }) => {
    await db.$transaction(async (tx) => {
      // DRAFT is the only state a pilot activation starts from. An unconditional
      // write would also revive a CANCELLED or EXPIRED license.
      const [license] = await tx.orgLicense.updateManyAndReturn({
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
      await writeAudit(tx, {
        actorUserId: ctx.session.user.id,
        actorKind: "ADMIN",
        organizationId: license.organizationId,
        action: "license.activated_without_payment",
        entityType: "OrgLicense",
        entityId: license.id,
        changes: [
          ACTIVATED,
          REASON_IN_OVERRIDE,
        ],
      });
    });
    await activateWaitingSeats(parsedInput.licenseId);
    revalidatePath("/admin/licenses");
    return { ok: true };
  });
