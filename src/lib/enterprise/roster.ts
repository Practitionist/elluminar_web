import "server-only";

import { writeAudit } from "@/lib/audit";
import { APPROVED_BUYER } from "@/lib/auth/tenant-access";
import { db } from "@/lib/db";
import { recordDepartures } from "@/lib/enterprise/departures";
import { endLicensedAccess } from "@/lib/enterprise/licensed-access";
import { addressesNotToInvite } from "@/lib/enterprise/person-invitations";
import { isUniqueViolationOn } from "@/lib/prisma-error";

import type { Prisma } from "@/generated/prisma/client";

/**
 * Parses `email[,name]` CSV (header row optional). Returns valid rows + rejects. Lines may end in
 * LF, CRLF or a lone CR (old Excel for Mac): without the last, such a file is one long line.
 */
export function parseRosterCsv(csv: string): {
  rows: Array<{ email: string; name?: string }>;
  rejects: Array<{ line: number; value: string; reason: string }>;
} {
  const rows: Array<{ email: string; name?: string }> = [];
  const rejects: Array<{ line: number; value: string; reason: string }> = [];
  const seen = new Set<string>();
  const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  const lines = csv.split(/\r\n|\n|\r/);
  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const [first, ...rest] = line.split(",").map((s) => s.trim().replace(/^"|"$/g, ""));
    const email = first?.toLowerCase() ?? "";
    if (i === 0 && email === "email") return; // header
    if (!emailRe.test(email)) {
      rejects.push({ line: i + 1, value: line, reason: "Invalid email" });
      return;
    }
    if (seen.has(email)) {
      rejects.push({ line: i + 1, value: email, reason: "Duplicate in file" });
      return;
    }
    seen.add(email);
    rows.push({ email, name: rest[0] || undefined });
  });
  return { rows, rejects };
}

/** A refusal whose message is meant for the person importing. */
export class RosterError extends Error {}

export type ImportResult = {
  /** Addresses given a seat (or, for a pool, to be invited), whether or not an account exists. */
  invited: string[];
  alreadySeated: string[];
  /**
   * Those of `alreadySeated` whose waiting seat was typed under the person's former address. They
   * get an invitation at the address typed now, because the first one may be out of their reach.
   */
  inviteAgain: string[];
  rejected: Array<{ email: string; reason: string }>;
};

export type SeatClaimOutcome = "invited" | "already-seated";

/**
 * Reserves a seat for one email inside an open transaction (the caller holds
 * the license row lock). The seat is always INVITED: typing an address never
 * activates anybody's account. `activateSeatsForUser` does that once the person
 * is a member of the organization, which takes accepting its invitation.
 *
 * Reuses a REVOKED seat row when this identity held one before —
 * `@@unique([licenseId, userId])` and the partial unique on
 * (licenseId, inviteEmail) make a blind create crash on re-invites. A
 * reused row keeps its `userId` for the same reason, so a reader must check
 * `status`, never `userId`, to know whether a seat has been taken up.
 *
 * A live seat keeps the address it was typed under when its holder changes theirs, so both the old
 * address and the new one find it, and neither gives the same person a second seat.
 */
export async function claimSeatForEmail(
  tx: Prisma.TransactionClient,
  license: { organizationId: string; licenseId: string },
  email: string,
): Promise<SeatClaimOutcome> {
  const { organizationId, licenseId } = license;
  const normalized = email.toLowerCase();
  const user = await tx.user.findUnique({ where: { email: normalized }, select: { id: true } });
  // Accounts this organization once knew by the address and that may have changed it since.
  const joinedAs = await tx.invitation.findMany({
    where: {
      organizationId,
      email: normalized,
      OR: [{ acceptedById: { not: null } }, { movedToUserId: { not: null } }],
    },
    select: { acceptedById: true, movedToUserId: true },
  });
  const knownIds = joinedAs.flatMap((i) => i.acceptedById ?? i.movedToUserId ?? []);

  const held = await tx.licenseSeat.findMany({
    where: {
      organizationId,
      licenseId,
      OR: [
        ...(user ? [{ userId: user.id }] : []),
        { userId: null, inviteEmail: normalized },
        {
          status: { not: "REVOKED" as const },
          OR: [{ inviteEmail: normalized }, { userId: { in: knownIds } }],
        },
      ],
    },
    select: { id: true, userId: true, status: true },
  });
  if (held.some((s) => s.status !== "REVOKED")) return "already-seated";
  const seat = held.find((s) => s.userId) ?? held[0];

  const data = {
    inviteEmail: normalized,
    status: "INVITED" as const,
    assignedAt: new Date(),
    activatedAt: null,
    revokedAt: null,
  };

  if (seat) {
    const reused = await tx.licenseSeat.updateMany({
      where: { id: seat.id, organizationId, status: "REVOKED" },
      data,
    });
    if (reused.count !== 1) return "already-seated";
  } else {
    await tx.licenseSeat.create({ data: { organizationId, licenseId, ...data } });
  }
  return "invited";
}

/** Locks one of the organization's license rows for the rest of the transaction. */
export async function lockLicense(
  tx: Prisma.TransactionClient,
  organizationId: string,
  licenseId: string,
) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM licenses
    WHERE id = ${licenseId}::uuid AND organization_id = ${organizationId}::uuid
    FOR UPDATE`;
  if (rows.length !== 1) throw new RosterError("License not found.");
}

/**
 * Seat-capacity-safe import: locks the license row (FOR UPDATE) so the
 * count-then-insert can't race a concurrent invite past `seats`.
 * Returns the emails that need org invitations (created by the caller,
 * outside this transaction — email sending doesn't belong in a DB lock).
 */
export async function importRosterRows(
  organizationId: string,
  licenseId: string,
  rows: Array<{ email: string; name?: string }>,
  audit?: { userId: string; parseRejects: number },
): Promise<ImportResult> {
  return db.$transaction(
    async (tx) => {
      await lockLicense(tx, organizationId, licenseId);
      const recordImport = async (r: ImportResult) => {
        if (!audit) return;
        await writeAudit(tx, {
          actorId: audit.userId,
          actorKind: "USER",
          organizationId,
          action: "roster.imported",
          entityType: "License",
          entityId: licenseId,
          changes: [
            { field: "invited", after: String(r.invited.length) },
            { field: "alreadySeated", after: String(r.alreadySeated.length) },
            { field: "rejected", after: String(r.rejected.length) },
            { field: "parseRejects", after: String(audit.parseRejects) },
          ],
        });
      };

      const license = await tx.license.findFirstOrThrow({
        where: { id: licenseId, organizationId },
        include: {
          seatsAssigned: {
            where: { status: { in: ["INVITED", "ACTIVATED"] } },
            include: { user: { select: { email: true } } },
          },
        },
      });
      if (license.status !== "ACTIVE") {
        throw new RosterError("This license isn't active yet. Import the roster once it is.");
      }
      const refusals = await addressesNotToInvite(tx, organizationId, [
        ...rows.map((r) => r.email),
        ...license.seatsAssigned.flatMap((s) => s.inviteEmail ?? []),
      ]);
      const refused = (email: string) => {
        const reason = refusals.get(email);
        return reason ? { email, reason } : null;
      };
      if (license.kind === "CREDIT_POOL") {
        // Pools have no seats: members redeem directly, so importing a pool's
        // roster only invites the addresses to the organization (the caller sends
        // ORG_STUDENT invitations; accepting one creates the membership).
        const result: ImportResult = {
          invited: rows.map((r) => r.email).filter((email) => !refusals.has(email)),
          alreadySeated: [],
          inviteAgain: [],
          rejected: rows.flatMap((r) => refused(r.email) ?? []),
        };
        await recordImport(result);
        return result;
      }

      const lower = (email?: string | null) => email?.toLowerCase() ?? "";
      const occupiedEmails = new Set(
        license.seatsAssigned.flatMap((s) => [lower(s.user?.email), lower(s.inviteEmail)]),
      );
      /** From the new address of a person to the one their waiting seat was typed under. */
      const movedWhileWaiting = new Map(
        license.seatsAssigned
          .filter((s) => s.status === "INVITED" && s.user && lower(s.user.email) !== lower(s.inviteEmail))
          .map((s) => [lower(s.user?.email), lower(s.inviteEmail)]),
      );
      let used = license.seatsAssigned.length;

      const result: ImportResult = { invited: [], alreadySeated: [], inviteAgain: [], rejected: [] };
      for (const row of rows) {
        if (occupiedEmails.has(row.email)) {
          result.alreadySeated.push(row.email);
          const typedAs = movedWhileWaiting.get(row.email);
          if (typedAs === undefined) continue;
          const reason = refusals.get(row.email) ?? refusals.get(typedAs);
          if (reason) result.rejected.push({ email: row.email, reason });
          else result.inviteAgain.push(row.email);
          continue;
        }
        const refusal = refused(row.email);
        if (refusal) {
          result.rejected.push(refusal);
          continue;
        }
        if (used >= license.seats) {
          result.rejected.push({ email: row.email, reason: "Seat capacity reached" });
          continue;
        }
        const outcome = await claimSeatForEmail(tx, { organizationId, licenseId }, row.email);
        if (outcome === "already-seated") {
          result.alreadySeated.push(row.email);
          continue;
        }
        result.invited.push(row.email);
        occupiedEmails.add(row.email);
        used += 1;
      }
      await recordImport(result);
      return result;
    },
    { timeout: 30_000 },
  );
}

/**
 * Takes up the INVITED seats waiting for this user's verified email. Two things must hold: the
 * licence is active and in its window, and the user is an ACTIVE member of the organization, which
 * only accepting an invitation (or owning it) gives. So a seat waits for whichever comes last, and
 * this is called after each: invitation acceptance, licence payment or activation, sign-in, and
 * `/learn`. Idempotent.
 */
export async function activateSeatsForUser(userId: string, email: string) {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { emailVerified: true },
  });
  // Unverified emails must never claim seats (account-takeover vector).
  if (!user?.emailVerified) return 0;

  const now = new Date();
  const seats = await db.licenseSeat.findMany({
    where: {
      status: "INVITED",
      ...waitingFor(userId, email),
      ...takeUpAllowed(userId, now),
    },
    select: { id: true, organizationId: true },
  });
  let activated = 0;
  for (const seat of seats) {
    try {
      const { count } = await db.licenseSeat.updateMany({
        // The conditions again: another request may have claimed or revoked it since the read.
        where: {
          id: seat.id,
          status: "INVITED",
          ...waitingFor(userId, email),
          ...takeUpAllowed(userId, now),
        },
        data: { userId, status: "ACTIVATED", activatedAt: now },
      });
      activated += count;
      // Someone who comes back is shown as they are now.
      if (count === 1) {
        await db.$transaction((tx) => recordDepartures(tx, seat.organizationId, userId));
      }
    } catch (err) {
      // The user already has a seat row on this licence under a former email address.
      if (!isUniqueViolationOn(err, "licenseId", "userId")) throw err;
    }
  }
  return activated;
}

/**
 * A seat waits for the account it is reserved for, and for whoever has the address it was typed
 * under, whichever takes it up first: an address can pass to another person at a college. Taking it
 * up also needs the membership, which someone who is not in the organization yet gets only with the
 * emailed invitation.
 */
const waitingFor = (userId: string, email: string) => ({
  OR: [{ userId }, { inviteEmail: email.toLowerCase() }],
});

/**
 * Seats still waiting for the address an account has just given up are reserved for that account.
 * Only for an address the account had confirmed. Where the licence already has a row for this person,
 * under the new address or their account, that one counts and nothing changes.
 */
export async function keepSeatsAfterEmailChange(userId: string, oldEmail: string, newEmail: string) {
  await db.licenseSeat.updateMany({
    where: {
      inviteEmail: oldEmail.toLowerCase(),
      status: "INVITED",
      license: {
        seatsAssigned: {
          none: {
            OR: [{ userId }, { inviteEmail: newEmail.toLowerCase(), status: { not: "REVOKED" } }],
          },
        },
      },
    },
    data: { userId },
  });
}

/** `activateSeatsForUser` for pages: a failure must never take the learner's home page down. */
export async function takeUpWaitingSeats(user: { id: string; email: string }) {
  await activateSeatsForUser(user.id, user.email).catch((err: unknown) =>
    console.error("[seat activation on /learn]", err),
  );
}

function takeUpAllowed(userId: string, now: Date) {
  return {
    license: { status: "ACTIVE" as const, startsAt: { lte: now }, endsAt: { gte: now } },
    organization: {
      ...APPROVED_BUYER,
      memberships: { some: { userId, status: "ACTIVE" as const } },
    },
  };
}

/**
 * Takes up the seats of one licence whose invited people are already members: for the moment the
 * licence becomes active, and for a roster that names existing members.
 */
export async function activateSeatsOnLicense(licenseId: string) {
  const { organizationId, kind, status } = await db.license.findUniqueOrThrow({
    where: { id: licenseId },
    select: { organizationId: true, kind: true, status: true },
  });
  // A credit pool is open to every member, so it brings back those whose last licence had ended.
  if (kind === "CREDIT_POOL" && status === "ACTIVE") {
    await db.$transaction((tx) => recordDepartures(tx, organizationId));
  }
  const seats = await db.licenseSeat.findMany({
    where: { licenseId, status: "INVITED", inviteEmail: { not: null } },
    select: { inviteEmail: true, userId: true },
  });
  if (seats.length === 0) return 0;
  const members = await db.user.findMany({
    where: {
      OR: [
        { email: { in: seats.map((s) => s.inviteEmail!) } },
        { id: { in: seats.flatMap((s) => s.userId ?? []) } },
      ],
      emailVerified: true,
      memberships: { some: { organizationId, status: "ACTIVE" } },
    },
    select: { id: true, email: true },
  });
  let activated = 0;
  for (const member of members) activated += await activateSeatsForUser(member.id, member.email);
  return activated;
}

/** Revokes a live seat of the organization and ends the access and unfinished project runs it paid for. */
export async function revokeSeatCore(
  tx: Prisma.TransactionClient,
  organizationId: string,
  seatId: string,
) {
  const seat = await tx.licenseSeat.findFirst({ where: { id: seatId, organizationId } });
  if (!seat) throw new RosterError("Seat not found.");
  const revoked = await tx.licenseSeat.updateMany({
    where: { id: seatId, organizationId, status: { in: ["INVITED", "ACTIVATED"] } },
    data: { status: "REVOKED", revokedAt: new Date() },
  });
  if (revoked.count !== 1) throw new RosterError("Seat is already revoked.");
  if (seat.userId) {
    await endLicensedAccess(
      tx,
      { licenseId: seat.licenseId, userId: seat.userId },
      "SEAT_REVOKED",
    );
    // An ORG_STUDENT is a learner here because of the seat; without another
    // activated seat in this organization the membership goes with it, or a revoked
    // employee could keep drawing on the credit pool. Higher roles are untouched.
    const otherSeats = await tx.licenseSeat.count({
      where: { organizationId, userId: seat.userId, status: "ACTIVATED", id: { not: seat.id } },
    });
    if (otherSeats === 0) {
      await tx.membership.updateMany({
        where: { organizationId, userId: seat.userId, role: "ORG_STUDENT", status: "ACTIVE" },
        data: { status: "REMOVED" },
      });
    }
    await recordDepartures(tx, organizationId, seat.userId);
  }
  return seat;
}
