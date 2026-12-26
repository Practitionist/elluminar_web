"use server";

import { revalidatePath } from "next/cache";

import { createOrgInvitation, sendInvitationEmail } from "@/lib/auth/organizations";
import { db } from "@/lib/db";
import {
  claimSeatForEmail,
  importRosterRows,
  lockOrgLicense,
  parseRosterCsv,
  revokeSeatCore,
} from "@/lib/enterprise/roster";
import { ActionError, orgActionClient } from "@/lib/safe-action";
import {
  importRosterSchema,
  seatActionSchema,
  transferSeatSchema,
} from "@/lib/validation/enterprise";

const orgAdminClient = orgActionClient(["OWNER", "ADMIN"]);

async function assertLicenseInTenant(licenseId: string, organizationId: string) {
  const license = await db.orgLicense.findFirst({ where: { id: licenseId, organizationId } });
  if (!license) throw new ActionError("License not found.");
  return license;
}

async function assertSeatInTenant(seatId: string, organizationId: string) {
  const seat = await db.licenseSeat.findFirst({ where: { id: seatId, organizationId } });
  if (!seat) throw new ActionError("Seat not found.");
  return seat;
}

/**
 * Sends MEMBER invitations to freshly seated addresses (best-effort): the seat
 * matches by verified email, so the invitation is only the notification. For a
 * credit pool (no seats) accepting the invitation is how the member joins.
 */
async function sendOrgInvitations(
  org: { id: string; displayName: string },
  inviter: { id: string; name: string },
  emails: string[],
): Promise<number> {
  let sent = 0;
  for (const email of emails) {
    try {
      const invited = await createOrgInvitation({
        organizationId: org.id,
        email,
        role: "MEMBER",
        inviterId: inviter.id,
      });
      if (!invited.ok) continue;
      await sendInvitationEmail({
        to: email,
        token: invited.token,
        organizationName: org.displayName,
        inviterName: inviter.name,
      });
      sent++;
    } catch (err) {
      console.error("[roster] invitation", err);
    }
  }
  return sent;
}

function toActionError(err: unknown, fallback: string): ActionError {
  if (err instanceof ActionError) return err;
  return new ActionError(err instanceof Error ? err.message : fallback);
}

export const importRoster = orgAdminClient
  .inputSchema(importRosterSchema)
  .action(async ({ parsedInput, ctx }) => {
    const license = await assertLicenseInTenant(parsedInput.licenseId, ctx.tenant.id);

    const { rows, rejects } = parseRosterCsv(parsedInput.csv);
    if (rows.length === 0) {
      throw new ActionError(
        rejects.length > 0
          ? `No valid rows (first problem: line ${rejects[0].line} — ${rejects[0].reason}).`
          : "The file is empty. Expected: email,name per line.",
      );
    }

    let result;
    try {
      result = await importRosterRows(ctx.tenant.id, parsedInput.licenseId, rows);
    } catch (err) {
      throw new ActionError(err instanceof Error ? err.message : "Import failed.");
    }

    const sent = await sendOrgInvitations(ctx.tenant, ctx.session.user, result.invited);
    // A seat is the grant (the invitation only notifies); a credit pool has no seats, so only
    // invitations actually created count (existing members and pending invitations are skipped).
    const invited = license.kind === "CREDIT_POOL" ? sent : result.invited.length;

    await db.auditLog.create({
      data: {
        actorUserId: ctx.session.user.id,
        actorKind: "USER",
        organizationId: ctx.tenant.id,
        action: "roster.imported",
        entityType: "OrgLicense",
        entityId: parsedInput.licenseId,
        changes: {
          create: [
            { field: "invited", after: String(invited) },
            { field: "alreadySeated", after: String(result.alreadySeated.length) },
            { field: "rejected", after: String(result.rejected.length) },
            { field: "parseRejects", after: String(rejects.length) },
          ],
        },
      },
    });

    revalidatePath(`/org/${ctx.tenant.slug}/roster`);
    return {
      invited,
      alreadySeated: result.alreadySeated.length,
      rejected: [
        ...rejects.map((r) => ({ email: r.value, reason: r.reason })),
        ...result.rejected,
      ],
    };
  });

export const revokeSeat = orgAdminClient
  .inputSchema(seatActionSchema)
  .action(async ({ parsedInput, ctx }) => {
    await assertSeatInTenant(parsedInput.seatId, ctx.tenant.id);
    try {
      await db.$transaction(async (tx) => {
        await revokeSeatCore(tx, ctx.tenant.id, parsedInput.seatId);
      });
    } catch (err) {
      throw toActionError(err, "Could not revoke the seat.");
    }
    revalidatePath(`/org/${ctx.tenant.slug}/roster`);
    return { ok: true };
  });

/** Revoke + invite a replacement under the same license-row lock semantics. */
export const transferSeat = orgAdminClient
  .inputSchema(transferSeatSchema)
  .action(async ({ parsedInput, ctx }) => {
    const seat = await assertSeatInTenant(parsedInput.seatId, ctx.tenant.id);

    const organizationId = ctx.tenant.id;
    try {
      await db.$transaction(async (tx) => {
        await lockOrgLicense(tx, organizationId, seat.licenseId);
        await revokeSeatCore(tx, organizationId, parsedInput.seatId);
        // Reuses a REVOKED row for the new email; rolls the revoke back if the
        // email already holds a live seat.
        const outcome = await claimSeatForEmail(
          tx,
          { organizationId, licenseId: seat.licenseId },
          parsedInput.newEmail,
        );
        if (outcome === "already-seated") {
          throw new ActionError("That email already holds a seat on this license.");
        }
      });
    } catch (err) {
      throw toActionError(err, "Could not transfer the seat.");
    }

    await sendOrgInvitations(ctx.tenant, ctx.session.user, [parsedInput.newEmail]);
    revalidatePath(`/org/${ctx.tenant.slug}/roster`);
    return { ok: true };
  });
