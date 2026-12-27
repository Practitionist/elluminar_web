"use server";

import { revalidatePath } from "next/cache";

import {
  createOrgInvitation,
  invitationQuotaAllows,
  INVITATIONS_PER_DAY,
} from "@/lib/auth/organizations";
import { writeAudit } from "@/lib/audit";
import { chatsChanged } from "@/lib/chat/sync";
import { db } from "@/lib/db";
import { queueInvitationEmails } from "@/lib/enterprise/invitation-mail";
import { addressesNotToInvite, closeInvitationsOfSeat } from "@/lib/enterprise/person-invitations";
import {
  activateSeatsOnLicense,
  claimSeatForEmail,
  importRosterRows,
  lockLicense,
  parseRosterCsv,
  revokeSeatCore,
  RosterError,
} from "@/lib/enterprise/roster";
import { ActionError, orgActionClient, rateLimit } from "@/lib/safe-action";
import {
  importRosterSchema,
  ROSTER_MAX_ROWS,
  seatActionSchema,
  transferSeatSchema,
} from "@/lib/validation/enterprise";

// Seats and invitations reach people outside the organization, so it must be approved.
const orgAdminClient = orgActionClient(["OWNER", "ADMIN"], { requireApproved: true });

async function assertLicenseInTenant(licenseId: string, organizationId: string) {
  const license = await db.license.findFirst({ where: { id: licenseId, organizationId } });
  if (!license) throw new ActionError("License not found.");
  return license;
}

async function assertSeatInTenant(seatId: string, organizationId: string) {
  const seat = await db.licenseSeat.findFirst({ where: { id: seatId, organizationId } });
  if (!seat) throw new ActionError("Seat not found.");
  return seat;
}

/**
 * Records MEMBER invitations and queues their mail. Existing members and addresses that already
 * hold a pending invitation are skipped. Returns how many invitations were created.
 */
async function inviteToOrganization(
  org: { id: string; displayName: string },
  inviter: { id: string; name: string },
  emails: string[],
): Promise<number> {
  const mail = [];
  for (const email of emails) {
    const invited = await createOrgInvitation({
      organizationId: org.id,
      email,
      role: "MEMBER",
      inviterId: inviter.id,
    });
    if (!invited.ok) continue;
    mail.push({
      to: email,
      token: invited.token,
      organizationName: org.displayName,
      inviterName: inviter.name,
    });
  }
  queueInvitationEmails(mail);
  return mail.length;
}

async function assertInvitationQuota(organizationId: string, inviterId: string, count: number) {
  if (!(await invitationQuotaAllows({ organizationId, inviterId, count }))) {
    throw new ActionError(
      `An organisation can send ${INVITATIONS_PER_DAY} invitations in 24 hours. Import the rest tomorrow.`,
    );
  }
}

/** Seats of people who are already members need no invitation. Best effort: `/learn` retries. */
async function activateMembers(licenseId: string) {
  await activateSeatsOnLicense(licenseId).catch((err: unknown) =>
    console.error("[roster] seat activation", err),
  );
}

function toActionError(err: unknown): unknown {
  return err instanceof RosterError ? new ActionError(err.message) : err;
}

export const importRoster = orgAdminClient
  .use(rateLimit("roster-import", { perOrganization: true }))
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

    if (rows.length > ROSTER_MAX_ROWS) {
      throw new ActionError(
        `Import at most ${ROSTER_MAX_ROWS} people at a time; this file has ${rows.length}.`,
      );
    }
    await assertInvitationQuota(ctx.tenant.id, ctx.session.user.id, rows.length);

    // Written before the import, so no roster goes in without the admin's confirmation on record.
    await db.$transaction((tx) =>
      writeAudit(tx, {
        actorId: ctx.session.user.id,
        actorKind: "USER",
        organizationId: ctx.tenant.id,
        action: "roster.adults_confirmed",
        entityType: "License",
        entityId: license.id,
        changes: [
          { field: "allListedAre18OrOlder", after: "true" },
          { field: "rows", after: String(rows.length) },
        ],
      }),
    );

    const result = await importRosterRows(ctx.tenant.id, parsedInput.licenseId, rows, {
      userId: ctx.session.user.id,
      parseRejects: rejects.length,
    }).catch((err: unknown) => {
      throw toActionError(err);
    });

    const sent = await inviteToOrganization(ctx.tenant, ctx.session.user, [
      ...result.invited,
      ...result.inviteAgain,
    ]);
    if (license.kind !== "CREDIT_POOL") await activateMembers(license.id);
    // Seats count whether or not an invitation was needed; a credit pool has no seats, so only
    // invitations actually created count (existing members and pending invitations are skipped).
    const invited = license.kind === "CREDIT_POOL" ? sent : result.invited.length;

    revalidatePath(`/org/${ctx.tenant.slug}/roster`);
    return {
      invited,
      alreadySeated: result.alreadySeated.length,
      rejected: [...rejects.map((r) => ({ email: r.value, reason: r.reason })), ...result.rejected],
    };
  });

export const revokeSeat = orgAdminClient
  .inputSchema(seatActionSchema)
  .action(async ({ parsedInput, ctx }) => {
    const organizationId = ctx.tenant.id;
    await db
      .$transaction(async (tx) => {
        const seat = await revokeSeatCore(tx, organizationId, parsedInput.seatId);
        await closeInvitationsOfSeat(tx, organizationId, seat);
        await writeAudit(tx, {
          actorId: ctx.session.user.id,
          actorKind: "USER",
          organizationId,
          action: "seat.revoked",
          entityType: "LicenseSeat",
          entityId: seat.id,
          changes: [{ field: "status", before: seat.status, after: "REVOKED" }],
        });
      })
      .catch((err: unknown) => {
        throw toActionError(err);
      });
    chatsChanged({ all: true });
    revalidatePath(`/org/${ctx.tenant.slug}/roster`);
    return { ok: true };
  });

/** Revoke + invite a replacement under the same license-row lock semantics. */
export const transferSeat = orgAdminClient
  .use(rateLimit("member-invite", { perOrganization: true }))
  .inputSchema(transferSeatSchema)
  .action(async ({ parsedInput, ctx }) => {
    const seat = await assertSeatInTenant(parsedInput.seatId, ctx.tenant.id);
    await assertInvitationQuota(ctx.tenant.id, ctx.session.user.id, 1);

    const organizationId = ctx.tenant.id;
    await db
      .$transaction(async (tx) => {
        await lockLicense(tx, organizationId, seat.licenseId);
        const license = await tx.license.count({
          where: { id: seat.licenseId, organizationId, status: "ACTIVE" },
        });
        if (license !== 1) throw new ActionError("This license isn't active.");
        const revoked = await revokeSeatCore(tx, organizationId, parsedInput.seatId);
        await closeInvitationsOfSeat(tx, organizationId, revoked);
        const newEmail = parsedInput.newEmail.toLowerCase();
        const refusal = (await addressesNotToInvite(tx, organizationId, [newEmail])).get(newEmail);
        if (refusal) throw new ActionError(refusal);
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
        await writeAudit(tx, {
          actorId: ctx.session.user.id,
          actorKind: "USER",
          organizationId,
          action: "seat.transferred",
          entityType: "LicenseSeat",
          entityId: seat.id,
          changes: [
            { field: "status", before: revoked.status, after: "REVOKED" },
            { field: "newHolderIs18OrOlder", after: "true" },
          ],
        });
      })
      .catch((err: unknown) => {
        throw toActionError(err);
      });
    chatsChanged({ all: true });

    await inviteToOrganization(ctx.tenant, ctx.session.user, [parsedInput.newEmail]);
    await activateMembers(seat.licenseId);
    revalidatePath(`/org/${ctx.tenant.slug}/roster`);
    return { ok: true };
  });
