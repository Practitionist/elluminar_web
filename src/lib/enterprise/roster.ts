import "server-only";

import { db } from "@/lib/db";
import { endLicensedAccess } from "@/lib/enterprise/licensed-access";

import type { Prisma } from "@/generated/prisma/client";

/** Parses `email[,name]` CSV (header row optional). Returns valid rows + rejects. */
export function parseRosterCsv(csv: string): {
  rows: Array<{ email: string; name?: string }>;
  rejects: Array<{ line: number; value: string; reason: string }>;
} {
  const rows: Array<{ email: string; name?: string }> = [];
  const rejects: Array<{ line: number; value: string; reason: string }> = [];
  const seen = new Set<string>();
  const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  const lines = csv.split(/\r?\n/);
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

export type ImportResult = {
  invited: string[];
  alreadySeated: string[];
  rejected: Array<{ email: string; reason: string }>;
};

export type SeatClaimOutcome = "activated" | "invited" | "already-seated";

/**
 * Seats one email on a license inside an open transaction (the caller holds
 * the license row lock). Reuses a REVOKED seat row when this identity held
 * one before — `@@unique([licenseId, userId])` and the partial unique on
 * (licenseId, lower(inviteEmail)) make a blind create crash on re-invites.
 */
export async function claimSeatForEmail(
  tx: Prisma.TransactionClient,
  license: { organizationId: string; licenseId: string },
  email: string,
): Promise<SeatClaimOutcome> {
  const { organizationId, licenseId } = license;
  const normalized = email.toLowerCase();
  const user = await tx.user.findUnique({
    where: { email: normalized },
    select: { id: true, emailVerified: true },
  });

  const seat =
    (user
      ? await tx.licenseSeat.findFirst({
          where: { organizationId, licenseId, userId: user.id },
        })
      : null) ??
    (await tx.licenseSeat.findFirst({
      where: {
        organizationId,
        licenseId,
        userId: null,
        inviteEmail: { equals: normalized, mode: "insensitive" },
      },
    }));

  if (seat && seat.status !== "REVOKED") return "already-seated";

  const data = user?.emailVerified
    ? {
        userId: user.id,
        inviteEmail: normalized,
        status: "ACTIVATED" as const,
        activatedAt: new Date(),
        revokedAt: null,
      }
    : {
        userId: null,
        inviteEmail: normalized,
        status: "INVITED" as const,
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
  if (data.status !== "ACTIVATED") return "invited";
  await ensureSeatMembership(tx, organizationId, data.userId);
  return "activated";
}

/**
 * An ACTIVATED seat makes its holder a member of the organization, in the
 * transaction that activates it: membership is what the credit pool and the
 * `/learn/org` benefits page check. A new membership is MEMBER and a REMOVED
 * one is restored as MEMBER; an existing ACTIVE role is never downgraded and a
 * SUSPENDED membership stays suspended. `skipDuplicates` (ON CONFLICT DO
 * NOTHING) keeps a concurrent insert from aborting the transaction.
 */
export async function ensureSeatMembership(
  tx: Prisma.TransactionClient,
  organizationId: string,
  userId: string,
) {
  await tx.membership.createMany({
    data: [{ organizationId, userId, role: "MEMBER", status: "ACTIVE" }],
    skipDuplicates: true,
  });
  await tx.membership.updateMany({
    where: { organizationId, userId, status: "REMOVED" },
    data: { status: "ACTIVE", role: "MEMBER" },
  });
}

/** Locks one of the organization's license rows for the rest of the transaction. */
export async function lockOrgLicense(
  tx: Prisma.TransactionClient,
  organizationId: string,
  licenseId: string,
) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM org_licenses
    WHERE id = ${licenseId}::uuid AND organization_id = ${organizationId}::uuid
    FOR UPDATE`;
  if (rows.length !== 1) throw new Error("License not found.");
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
): Promise<ImportResult> {
  return db.$transaction(async (tx) => {
    await lockOrgLicense(tx, organizationId, licenseId);

    const license = await tx.orgLicense.findFirstOrThrow({
      where: { id: licenseId, organizationId },
      include: {
        seatsAssigned: {
          where: { status: { in: ["INVITED", "ACTIVATED"] } },
          include: { user: { select: { email: true } } },
        },
      },
    });
    if (license.status !== "ACTIVE" && license.status !== "DRAFT") {
      throw new Error("License is not active.");
    }
    if (license.kind === "CREDIT_POOL") {
      // Pools have no seats: members redeem directly, so importing a pool's
      // roster only invites the addresses to the organization (the caller sends
      // MEMBER invitations; accepting one creates the membership).
      return { invited: rows.map((r) => r.email), alreadySeated: [], rejected: [] };
    }

    const occupiedEmails = new Set(
      license.seatsAssigned.map((s) =>
        (s.user?.email ?? s.inviteEmail ?? "").toLowerCase(),
      ),
    );
    let used = license.seatsAssigned.length;

    const result: ImportResult = { invited: [], alreadySeated: [], rejected: [] };
    for (const row of rows) {
      if (occupiedEmails.has(row.email)) {
        result.alreadySeated.push(row.email);
        continue;
      }
      if (used >= license.seats) {
        result.rejected.push({ email: row.email, reason: "Seat capacity reached" });
        continue;
      }
      // Seats verified users directly; reuses a REVOKED row for re-invites.
      const outcome = await claimSeatForEmail(tx, { organizationId, licenseId }, row.email);
      if (outcome === "already-seated") {
        result.alreadySeated.push(row.email);
        continue;
      }
      if (outcome === "invited") result.invited.push(row.email);
      occupiedEmails.add(row.email);
      used += 1;
    }
    return result;
  });
}

/**
 * Single auto-match entry point: claims any INVITED seats matching this
 * verified email across active licenses. Idempotent; safe to call from
 * sign-in hooks, invitation acceptance, and layout lazy checks.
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
      userId: null,
      status: "INVITED",
      inviteEmail: { equals: email, mode: "insensitive" },
      license: { status: "ACTIVE", startsAt: { lte: now }, endsAt: { gte: now } },
    },
  });
  let activated = 0;
  for (const seat of seats) {
    await db.$transaction(async (tx) => {
      const updated = await tx.licenseSeat.updateMany({
        where: { id: seat.id, userId: null, status: "INVITED" }, // guard against a concurrent claim
        data: { userId, status: "ACTIVATED", activatedAt: now },
      });
      if (updated.count !== 1) return;
      await ensureSeatMembership(tx, seat.organizationId, userId);
      activated += 1;
    });
  }
  return activated;
}

/** Revokes a live seat of the organization and ends the access and unfinished project runs it paid for. */
export async function revokeSeatCore(
  tx: Prisma.TransactionClient,
  organizationId: string,
  seatId: string,
) {
  const seat = await tx.licenseSeat.findFirst({ where: { id: seatId, organizationId } });
  if (!seat) throw new Error("Seat not found.");
  const revoked = await tx.licenseSeat.updateMany({
    where: { id: seatId, organizationId, status: { in: ["INVITED", "ACTIVATED"] } },
    data: { status: "REVOKED", revokedAt: new Date() },
  });
  if (revoked.count !== 1) throw new Error("Seat is already revoked.");
  if (seat.userId) {
    await endLicensedAccess(
      tx,
      { orgLicenseId: seat.licenseId, userId: seat.userId },
      "SEAT_REVOKED",
    );
    // The seat made its holder a MEMBER (ensureSeatMembership); without another
    // activated seat in this organization that access goes with it, or a revoked
    // employee could keep drawing on the credit pool. Higher roles are untouched.
    const otherSeats = await tx.licenseSeat.count({
      where: { organizationId, userId: seat.userId, status: "ACTIVATED", id: { not: seat.id } },
    });
    if (otherSeats === 0) {
      await tx.membership.updateMany({
        where: { organizationId, userId: seat.userId, role: "MEMBER", status: "ACTIVE" },
        data: { status: "REMOVED" },
      });
    }
  }
  return seat;
}
