"use server";

import { revalidatePath } from "next/cache";

import { recordAudit } from "@/lib/audit";
import { amountInputToMinor } from "@/lib/commerce/amounts";
import { chargeLine, issueTaxInvoice } from "@/lib/commerce/invoices";
import { db } from "@/lib/db";
import { postLedgerTransaction } from "@/lib/commerce/ledger";
import { ledgerKeys, platformChargeRecipe } from "@/lib/commerce/ledger-recipes";
import { getGstRateBps } from "@/lib/commerce/pricing";
import { activateLicenseIfPaid } from "@/lib/enterprise/license-funding";
import { endLicensedAccess } from "@/lib/enterprise/licensed-access";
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

const orgAdminClient = orgActionClient(["OWNER", "ADMIN"]);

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
        throw new ActionError("Program not found in this organization.");
      }
    }
    // A seat on this license lazily enrolls into every course in scope, so the
    // scope may only name what the org could pick from the form: published
    // marketplace courses. Anything else would be a way into a private course.
    if (parsedInput.kind === "CATALOG" && parsedInput.catalogCourseIds.length > 0) {
      const courseIds = [...new Set(parsedInput.catalogCourseIds)];
      const listed = await db.course.count({
        where: { id: { in: courseIds }, status: "PUBLISHED", visibility: "MARKETPLACE" },
      });
      if (listed !== courseIds.length) {
        throw new ActionError("One of the selected courses isn't available.");
      }
    }

    const license = await db.orgLicense.create({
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

    await db.auditLog.create({
      data: {
        actorUserId: ctx.session.user.id,
        actorKind: "USER",
        organizationId: ctx.tenant.id,
        action: "license.created",
        entityType: "OrgLicense",
        entityId: license.id,
        changes: {
          create: [
            { field: "kind", after: license.kind },
            { field: "seats", after: String(license.seats) },
          ],
        },
      },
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
      if (cancelled.count !== 1) throw new ActionError("License not found or already ended.");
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
        where: { id: license.id, status: { in: ["DRAFT", "ACTIVE"] } },
        data: { updatedAt: new Date() },
      });
      if (open.count !== 1) {
        throw new ActionError("This license is cancelled or expired; it can't take a payment.");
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
      // Contract money is platform revenue with GST inside it, as every price is.
      await postLedgerTransaction(tx, {
        kind: "SALE",
        idempotencyKey: ledgerKeys.licensePayment(payment.id),
        currency: license.currency,
        lines: platformChargeRecipe({ amountMinor, gstRateBps }),
        paymentId: payment.id,
        createdById: ctx.session.user.id,
        memo: `Enterprise contract: ${license.organization.displayName} (${license.kind})`,
      });
      await issueTaxInvoice(tx, {
        target: { orgLicenseId: license.id },
        paymentId: payment.id,
        currency: license.currency,
        buyer: {
          name: license.organization.displayName,
          gstin: license.organization.gstin,
          stateCode: license.organization.stateCode ?? license.organization.gstin?.slice(0, 2) ?? null,
        },
        lines: [
          chargeLine(`Enterprise licence (${license.kind.toLowerCase().replace("_", " ")})`, amountMinor, gstRateBps),
        ],
      });
      await recordAudit(tx, {
        actorUserId: ctx.session.user.id,
        actorKind: "ADMIN",
        organizationId: license.organizationId,
        action: "license.payment.recorded",
        entityType: "OrgLicense",
        entityId: license.id,
        changes: [
          { field: "amountMinor", after: amountMinor.toString() },
          { field: "paymentId", after: payment.id },
        ],
      });
      return activateLicenseIfPaid(tx, license.id);
    }, LICENSE_TX_OPTIONS);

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
      await recordAudit(tx, {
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
        ],
      });
      return activateLicenseIfPaid(tx, before.id);
    });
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
        },
        data: { creditAllowanceMinor },
      });
      if (!before || count !== 1) throw new ActionError("Credit pool not found or already ended.");
      await recordAudit(tx, {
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
          { field: "reason", after: parsedInput.reason },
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
        where: { id: parsedInput.licenseId, status: "DRAFT" },
        data: {
          status: "ACTIVE",
          activatedAt: new Date(),
          activationOverrideReason: parsedInput.reason,
        },
        select: { id: true, organizationId: true },
      });
      if (!license) throw new ActionError("License not found or no longer a draft.");
      await recordAudit(tx, {
        actorUserId: ctx.session.user.id,
        actorKind: "ADMIN",
        organizationId: license.organizationId,
        action: "license.activated.unpaid",
        entityType: "OrgLicense",
        entityId: license.id,
        changes: [{ field: "reason", after: parsedInput.reason }],
      });
    });
    revalidatePath("/admin/licenses");
    return { ok: true };
  });
