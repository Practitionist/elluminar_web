import "server-only";

import { z } from "zod";

import { writeAudit } from "@/lib/audit";
import { findAccount } from "@/lib/auth/block-account";
import { staffRefundSelect } from "@/lib/commerce/refund-request";
import { db } from "@/lib/db";
import { isGrantLive } from "@/lib/learning/enrollment";

/**
 * Staff find a person and read what helps to answer them. Only this person's own rows, and never a password, a chat, what
 * they handed in, or the text of a complaint: those have pages and rules of their own.
 */

const ORDER_NO = /^#?(\d{1,9})$/;
/** As `formatVerificationCode` makes them. */
const CERTIFICATE_CODE = /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/;

export type FoundBy = "id" | "email" | "order" | "certificate";

/** An order number as people type it: "123" or "#123". Null when it is none. */
export function orderNoOf(typed: string): number | null {
  const digits = ORDER_NO.exec(typed.trim())?.[1];
  return digits ? Number(digits) : null;
}

/** Which kind of thing was typed. */
export function lookupKind(typed: string): FoundBy {
  const text = typed.trim();
  if (z.uuid().safeParse(text).success) return "id";
  if (orderNoOf(text) !== null) return "order";
  return CERTIFICATE_CODE.test(text.toUpperCase()) ? "certificate" : "email";
}

async function ownerOf(typed: string, by: FoundBy): Promise<string | null> {
  switch (by) {
    case "order": {
      const order = await db.order.findFirst({
        where: { orderNo: orderNoOf(typed)!, status: { not: "DRAFT" } },
        select: { userId: true },
      });
      return order?.userId ?? null;
    }
    case "certificate": {
      const credential = await db.credential.findUnique({
        where: { verificationCode: typed.trim().toUpperCase() },
        select: { userId: true },
      });
      return credential?.userId ?? null;
    }
    default:
      return typed;
  }
}

/** The person behind an email address, an account id, an order number or a certificate code. Whoever is found is a look, and is recorded. */
export async function lookAtPerson(staffId: string, typed: string) {
  const by = lookupKind(typed);
  const key = await ownerOf(typed, by);
  const person = key ? await findAccount(key) : null;
  if (!person) return null;
  // First, so that nothing is shown that was not recorded.
  await db.$transaction((tx) =>
    writeAudit(tx, {
      actorId: staffId,
      actorKind: "ADMIN",
      action: "user.viewed",
      entityType: "User",
      entityId: person.id,
      changes: [{ field: "foundBy", after: by }],
    }),
  );
  return person;
}

/** The newest of each kind; the page says so when there are more. */
export const SHOWN = 50;

export async function personRecord(person: { id: string; email: string }, now = new Date()) {
  const { id: userId, email } = person;
  const title = { select: { product: { select: { title: true } } } } as const;
  const newest = { orderBy: { createdAt: "desc" }, take: SHOWN } as const;
  const [orders, enrollments, runs, certificates, complaints, plans, organizations] = await Promise.all([
    db.order.findMany({
      where: { userId, status: { not: "DRAFT" } },
      ...newest,
      select: {
        id: true, orderNo: true, status: true, totalMinor: true, createdAt: true,
        items: { select: staffRefundSelect },
        payments: { select: { refunds: { select: { id: true, status: true, refusalReason: true } } } },
      },
    }),
    db.enrollment.findMany({
      where: { userId },
      ...newest,
      select: {
        id: true, progressBps: true, completedAt: true, activatedAt: true, course: title,
        cohort: { select: { name: true, status: true, cancelReason: true } },
        grants: { select: { startsAt: true, expiresAt: true, revokedAt: true } },
      },
    }),
    db.projectRun.findMany({
      where: { userId },
      ...newest,
      select: { id: true, status: true, dueAt: true, createdAt: true, project: title },
    }),
    db.credential.findMany({
      where: { userId },
      ...newest,
      select: { id: true, title: true, kind: true, verificationCode: true, issuedAt: true, revokedAt: true, revokeReason: true },
    }),
    db.complaint.findMany({
      // Also what they sent without signing in. Anybody can type an address there, so the page says so.
      where: { OR: [{ userId }, { email, userId: null }] },
      ...newest,
      select: { id: true, number: true, kind: true, status: true, createdAt: true, userId: true },
    }),
    db.subscription.findMany({
      where: { userId },
      ...newest,
      select: { id: true, status: true, currentPeriodEnd: true, cancelAtPeriodEnd: true, plan: title },
    }),
    db.membership.findMany({
      where: { userId },
      ...newest,
      select: { id: true, role: true, status: true, organization: { select: { displayName: true } } },
    }),
  ]);
  return {
    orders: orders.map(({ payments, ...order }) => ({
      ...order,
      refunds: payments.flatMap((p) => p.refunds),
    })),
    enrollments: enrollments.map(({ grants, ...e }) => ({ ...e, open: grants.some((g) => isGrantLive(g, now)) })),
    runs,
    certificates,
    complaints,
    plans,
    organizations,
  };
}
