"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { amountInputToMinor } from "@/lib/commerce/amounts";
import { db } from "@/lib/db";
import { postLedgerTransaction } from "@/lib/commerce/ledger";
import { ledgerKeys, platformChargeRecipe } from "@/lib/commerce/ledger-recipes";
import { getGstRateBps } from "@/lib/commerce/pricing";
import { isUniqueViolationOn } from "@/lib/prisma-error";
import { ActionError, adminActionClient, orgActionClient } from "@/lib/safe-action";
import {
  createLicenseSchema,
  licenseIdInput,
  recordLicensePaymentSchema,
} from "@/lib/validation/enterprise";

const orgAdminClient = orgActionClient(["OWNER", "ADMIN"]);

/**
 * Creates a license as DRAFT. Activation happens when the platform records
 * the contract payment (sales-led) or via the explicit admin activate action.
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
        where: { id: parsedInput.licenseId, organizationId: ctx.tenant.id },
        data: { status: "CANCELLED" },
      });
      if (cancelled.count !== 1) throw new ActionError("License not found.");
      await tx.enrollment.updateMany({
        where: { orgLicenseId: parsedInput.licenseId, status: "ACTIVE" },
        data: { status: "EXPIRED", expiresAt: new Date() },
      });
    });
    revalidatePath(`/org/${ctx.tenant.slug}/licenses`);
    return { ok: true };
  });

/** Platform admin: record the contract payment — activates a DRAFT license. */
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

    await db.$transaction(async (tx) => {
      // First statement on purpose: it takes the licence's row lock, so a
      // cancellation racing this payment waits for it, and a licence already
      // cancelled or expired takes no money. DRAFT activates; ACTIVE (a later
      // instalment) stays ACTIVE.
      const open = await tx.orgLicense.updateMany({
        where: { id: license.id, status: { in: ["DRAFT", "ACTIVE"] } },
        data: { status: "ACTIVE" },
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
    });

    await db.auditLog.create({
      data: {
        actorUserId: ctx.session.user.id,
        actorKind: "ADMIN",
        organizationId: license.organizationId,
        action: "license.payment.recorded",
        entityType: "OrgLicense",
        entityId: license.id,
        changes: {
          create: [
            { field: "amountMinor", after: amountMinor.toString() },
            { field: "reference", after: ref },
          ],
        },
      },
    });

    revalidatePath("/admin/licenses");
    return { ok: true };
  });

/** Platform admin: activate without payment (e.g. pilot/POC). */
export const activateLicense = adminActionClient
  .inputSchema(z.object({ licenseId: z.uuid() }))
  .action(async ({ parsedInput }) => {
    // DRAFT is the only state a pilot activation starts from. An unconditional
    // write would also revive a CANCELLED or EXPIRED license.
    const { count } = await db.orgLicense.updateMany({
      where: { id: parsedInput.licenseId, status: "DRAFT" },
      data: { status: "ACTIVE" },
    });
    if (count !== 1) throw new ActionError("License not found or no longer a draft.");
    revalidatePath("/admin/licenses");
    return { ok: true };
  });
