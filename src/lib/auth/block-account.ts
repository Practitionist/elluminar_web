import "server-only";

import * as Sentry from "@sentry/nextjs";
import { z } from "zod";

import { env } from "@/env";
import { writeAudit } from "@/lib/audit";
import { type BlockReason, blockWords } from "@/lib/auth/block-reasons";
import { ORGANIZATION_ROLE_LABEL } from "@/lib/auth/roles";
import { BRAND } from "@/lib/brand";
import { chatsChanged } from "@/lib/chat/sync";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { ACTIVE_ASSIGNMENT_WHERE } from "@/lib/learning/mentor-assignments";
import { UNFINISHED_RUN_STATUSES } from "@/lib/learning/project-runs";
import { sanitizeName } from "@/lib/names";
import { onlyOwnerWhere } from "@/lib/privacy/blockers";
import { refreshReviews } from "@/lib/reviews/public";
import { REVIEWED_PRODUCT } from "@/lib/reviews/standing";

/**
 * Staff block an account and open it again. A block closes the account and nothing else: what the person bought, teaches or
 * runs stays as it is, and staff settle it by hand (`runningOf`). Who counts as blocked is `isBlocked`.
 */

type Person = { id: string; name: string; email: string };

/** The account with this address or id, for the staff page. An erased one has nothing left to block. */
export async function findAccount(typed: string) {
  const q = typed.trim().toLowerCase();
  const by = z.uuid().safeParse(q).success ? { id: q } : { email: q };
  return db.user.findFirst({ where: { ...by, erasedAt: null }, select: ACCOUNT });
}

const ACCOUNT = {
  id: true, name: true, email: true, role: true, createdAt: true, banned: true, banReason: true, banExpires: true,
} as const;

export const blockedAccounts = () =>
  db.user.findMany({
    where: { banned: true, erasedAt: null },
    orderBy: { updatedAt: "desc" },
    take: 100,
    select: ACCOUNT,
  });

/** What goes on although the account is closed. Nothing of it ends by itself, so each needs a decision of staff. */
export async function runningOf(userId: string) {
  const title = { select: { product: { select: { title: true } } } } as const;
  const [runs, assignments, seats, memberships, onlyOwner, plans] = await Promise.all([
    db.projectRun.findMany({
      where: { userId, status: { in: UNFINISHED_RUN_STATUSES } },
      select: { id: true, project: title },
    }),
    db.mentorAssignment.findMany({
      where: { ...ACTIVE_ASSIGNMENT_WHERE, mentorProfile: { userId } },
      select: { id: true, projectRun: { select: { project: title, user: { select: { name: true } } } } },
    }),
    db.licenseSeat.findMany({
      where: { userId, status: { not: "REVOKED" }, license: { status: "ACTIVE" } },
      select: { id: true, licenseId: true, organization: { select: { displayName: true } } },
    }),
    db.membership.findMany({
      where: { userId, status: "ACTIVE", organization: { status: { not: "CLOSED" } } },
      select: { id: true, role: true, organizationId: true, organization: { select: { displayName: true } } },
    }),
    db.organization.findMany({ where: onlyOwnerWhere(userId), select: { id: true } }),
    db.subscription.findMany({
      where: { userId, status: { in: ["TRIALING", "ACTIVE", "PAST_DUE", "PAUSED"] } },
      select: { id: true, plan: title },
    }),
  ]);
  const alone = new Set(onlyOwner.map((o) => o.id));
  return [
    {
      what: "Projects they work on",
      todo: "Their time runs on, and their mentor waits. Refund the project (under Orders), or tell the mentor what happens. Without an order there is nothing to refund.",
      items: runs.map((r) => ({ id: r.id, text: r.project.product.title, href: "/admin/projects" })),
    },
    {
      what: "Students they mentor",
      todo: "These students get no answer. Give each of them another mentor.",
      items: assignments.map((a) => ({
        id: a.id,
        text: `${a.projectRun.project.product.title}, student ${a.projectRun.user.name}`,
        href: "/admin/projects",
      })),
    },
    {
      what: "Seats a college or company pays for",
      todo: "The seat stays taken. Tell the organisation, which can take it back.",
      items: seats.map((s) => ({ id: s.id, text: s.organization.displayName, href: `/admin/licenses/${s.licenseId}` })),
    },
    {
      what: "Organisations they belong to",
      todo: "It goes on without them. Where they are the only owner, nobody can manage the team.",
      items: memberships.map((m) => ({
        id: m.id,
        text: `${m.organization.displayName}, ${ORGANIZATION_ROLE_LABEL[m.role]}${alone.has(m.organizationId) ? ", the only owner" : ""}`,
        href: "/admin/tenants",
      })),
    },
    {
      what: "Memberships they pay for",
      todo: "The payment provider goes on taking the money, and they can't cancel. Cancel it at the provider if it should end.",
      items: plans.map((p) => ({ id: p.id, text: p.plan.product.title, href: null })),
    },
  ];
}

/** Null when it is not an open account of an ordinary person: of our own team, erased, or blocked already. */
export async function blockAccount(input: { staffId: string; userId: string; reason: BlockReason; note: string }) {
  const { staffId, userId: id, reason, note } = input;
  const now = new Date();
  const words = blockWords(reason, note);
  const blocked = await db.$transaction(async (tx) => {
    // One statement decides, so nobody becomes staff in between. A block whose end has passed is none.
    const [person] = await tx.user.updateManyAndReturn({
      where: { id, role: "USER", erasedAt: null, OR: [{ banned: false }, { banExpires: { lt: now } }] },
      data: { banned: true, banReason: words, banExpires: null },
      select: { id: true, name: true, email: true },
    });
    if (!person) return null;
    await tx.session.deleteMany({ where: { userId: id } });
    await writeAudit(tx, {
      actorId: staffId,
      actorKind: "ADMIN",
      action: "user.blocked",
      entityType: "User",
      entityId: id,
      changes: [{ field: "reason", after: reason }],
    });
    return person;
  });
  if (!blocked) return null;
  await afterChange(id);
  return {
    mailed: await tell(blocked, `account-blocked/${id}/${now.getTime()}`, "Your account is blocked", [
      `We have blocked your ${BRAND.name} account. You can't sign in from now on.`,
      `The reason: ${words}`,
      "What you bought and your certificates are not deleted, and nothing was refunded or ended by this. If a project, a seat or a membership of yours is still running, we look at it one by one.",
      "If you don't agree, write to us on the complaints page. You don't need to sign in there. Somebody reads what you write and answers you.",
    ]),
  };
}

/** Null when it was not blocked. */
export async function unblockAccount({ staffId, userId: id }: { staffId: string; userId: string }) {
  const now = new Date();
  const opened = await db.$transaction(async (tx) => {
    const [person] = await tx.user.updateManyAndReturn({
      where: { id, banned: true, erasedAt: null },
      data: { banned: false, banReason: null, banExpires: null },
      select: { id: true, name: true, email: true },
    });
    if (!person) return null;
    await writeAudit(tx, { actorId: staffId, actorKind: "ADMIN", action: "user.unblocked", entityType: "User", entityId: id });
    return person;
  });
  if (!opened) return null;
  await afterChange(id);
  return {
    mailed: await tell(opened, `account-unblocked/${id}/${now.getTime()}`, "Your account is open again", [
      `Your ${BRAND.name} account is no longer blocked. You can sign in as before.`,
      "What ended or was moved to somebody else in the meantime stays so. If something is missing, write to us on the complaints page.",
    ]),
  };
}

/** Chats lose or get back the person now, and pages that show their name are built anew. */
async function afterChange(userId: string) {
  chatsChanged({ userId });
  const reviews = await db.productReview.findMany({
    where: { userId, status: "PUBLISHED", showName: true },
    select: { product: { select: REVIEWED_PRODUCT } },
  });
  for (const { product } of reviews) refreshReviews(product);
}

/** Writes to a person about what staff decided. False when the email could not go out: the decision stands either way. */
export async function tell({ name, email }: Person, key: string, subject: string, lines: string[]): Promise<boolean> {
  try {
    await sendEmail(
      {
        kind: "case",
        to: email,
        subject: `${subject}: ${BRAND.name}`,
        text: [`Hi ${sanitizeName(name, "there")},`, ...lines].join("\n\n"),
        why: `You got this email because it is about the ${BRAND.name} account with this address.`,
        action: { label: "Write to us", url: `${env.NEXT_PUBLIC_APP_URL}/complaints` },
      },
      { key, timeoutMs: 10_000 },
    );
    return true;
  } catch (err) {
    console.error("[account mail]", key);
    Sentry.captureException(err, { tags: { area: "accounts" } });
    return false;
  }
}
