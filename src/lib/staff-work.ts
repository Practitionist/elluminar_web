import "server-only";

import { cache } from "react";

import { env } from "@/env";
import { failedForGoodWhere } from "@/lib/commerce/event-retry";
import { payoutPositions } from "@/lib/commerce/payout-eligibility";
import { WAITING } from "@/lib/complaints/kinds";
import { db } from "@/lib/db";
import type { NewReminder } from "@/lib/email/outbox";
import { formatIstDate, isoDay, istDay, istDayStart } from "@/lib/ist";
import { countOwedReviews, countRunsWithWorkLeft, loadOwedReviews, loadRunsWithWorkLeft } from "@/lib/learning/due-dates";
import {
  BLOCKED_MENTOR_RUN_WHERE,
  HOLDING_REFUND_WHERE,
  OWED_REFUND_WHERE,
  runStateSelect,
  VACANT_RUN_WHERE,
  vacantSince,
} from "@/lib/learning/project-runs";
import { REACHABLE } from "@/lib/notices/choices";
import { notifyStaffDaily } from "@/lib/observability/staff-notice";
import { OPEN_REQUESTS } from "@/lib/privacy/requests";

/**
 * Everything that waits for somebody on the staff, each counted in one place. The dashboard, the numbers in the menu and the
 * daily notice and email read it from here. What cannot wait a day has a notice of its own when it happens (`notifyStaff`).
 */

/** Something that waits: since when, and until when it has to be done, where a rule says so. */
type Waiting = { since: Date | null; due?: Date | null };
type Tally = { count: number; fresh: number; since: Date | null; due: Date | null };
type Queue = { label: string; href: `/admin/${string}`; load: (now: Date) => Promise<Tally> };
export type StaffWork = Tally & Pick<Queue, "label" | "href"> & { key: string };

const DAY = 86_400_000;
/** What came since the last daily notice counts as new. */
const isFresh = (since: Date | null, now: Date) => since !== null && now.getTime() - since.getTime() < DAY;
const first = (dates: Array<Date | null | undefined>): Date | null => {
  const times = dates.flatMap((d) => (d ? [d.getTime()] : []));
  return times.length > 0 ? new Date(times.reduce((a, b) => Math.min(a, b))) : null;
};
const tally = (rows: Waiting[], now: Date): Tally => ({
  count: rows.length,
  fresh: rows.filter((r) => isFresh(r.since, now)).length,
  since: first(rows.map((r) => r.since)),
  due: first(rows.map((r) => r.due)),
});

const QUEUES = {
  // While a refund is open nobody can assign a mentor: then the request is what waits.
  "first-mentor": {
    label: "Projects without a first mentor",
    href: "/admin/projects",
    load: async (now) =>
      tally(
        (
          await db.projectRun.findMany({
            where: {
              status: "PENDING_KICKOFF",
              OR: [{ orderItemId: null }, { orderItem: { is: { refunds: { none: HOLDING_REFUND_WHERE } } } }],
            },
            select: { createdAt: true },
          })
        ).map((r) => ({ since: r.createdAt })),
        now,
      ),
  },
  vacancies: {
    label: "Projects whose mentor left or is blocked",
    href: "/admin/projects",
    async load(now) {
      const [vacant, blocked] = await Promise.all([
        db.projectRun.findMany({ where: VACANT_RUN_WHERE, select: runStateSelect }),
        db.projectRun.findMany({
          where: BLOCKED_MENTOR_RUN_WHERE,
          select: {
            mentorAssignments: {
              where: { role: "PRIMARY", unassignedAt: null },
              select: { mentorProfile: { select: { userId: true } } },
            },
          },
        }),
      ]);
      const mentorOf = (run: (typeof blocked)[number]) => run.mentorAssignments[0]!.mentorProfile.userId;
      // Only the log holds the day of a block. The newest one counts.
      const blocks = await db.auditLog.findMany({
        where: { action: "user.blocked", entityType: "User", entityId: { in: blocked.map(mentorOf) } },
        orderBy: { createdAt: "asc" },
        select: { entityId: true, createdAt: true },
      });
      const blockedAt = new Map(blocks.map((b) => [b.entityId, b.createdAt]));
      return tally(
        [
          ...vacant.map((run) => ({ since: vacantSince(run) })),
          ...blocked.map((run) => ({ since: blockedAt.get(mentorOf(run)) ?? null })),
        ],
        now,
      );
    },
  },
  appeals: {
    label: "Appeals against a final marking",
    href: "/admin/projects",
    load: async (now) =>
      tally(
        (await db.verdictAppeal.findMany({ where: { status: "OPEN" }, select: { createdAt: true } })).map((a) => ({
          since: a.createdAt,
        })),
        now,
      ),
  },
  "late-reviews": {
    label: "Reviews that mentors owe and are late",
    href: "/admin/projects",
    async load(now) {
      const late = { due: { lt: istDayStart(istDay(now)) } };
      const [count, fresh, [longest]] = await Promise.all([
        countOwedReviews(now, late),
        countOwedReviews(now, { due: { ...late.due, gte: istDayStart(istDay(now) - 1) } }),
        loadOwedReviews(now, late, 1),
      ]);
      return { count, fresh, since: longest?.dueAt ?? null, due: null };
    },
  },
  "late-projects": {
    label: "Projects past their due date",
    href: "/admin/projects",
    async load(now) {
      const late = { due: { lt: istDayStart(istDay(now)) } };
      const [count, fresh, [longest]] = await Promise.all([
        countRunsWithWorkLeft(now, late),
        countRunsWithWorkLeft(now, { due: { ...late.due, gte: istDayStart(istDay(now) - 1) } }),
        loadRunsWithWorkLeft(now, late, 1),
      ]);
      return { count, fresh, since: longest?.dueAt ?? null, due: null };
    },
  },
  refunds: {
    label: "Refund requests",
    href: "/admin/refunds",
    load: async (now) =>
      tally(
        (await db.refund.findMany({ where: { status: "REQUESTED" }, select: { createdAt: true } })).map((r) => ({
          since: r.createdAt,
        })),
        now,
      ),
  },
  "failed-refunds": {
    label: "Refunds that did not go out",
    href: "/admin/refunds",
    load: async (now) =>
      tally(
        (await db.refund.findMany({ where: OWED_REFUND_WHERE, select: { createdAt: true } })).map((r) => ({
          since: r.createdAt,
        })),
        now,
      ),
  },
  "payment-messages": {
    label: "Payment messages that failed for good",
    href: "/admin/payment-messages",
    // It waits for staff since its last try.
    load: async (now) =>
      tally(
        (
          await db.webhookEvent.findMany({
            where: failedForGoodWhere(now),
            select: { receivedAt: true, lastAttemptedAt: true },
          })
        ).map((m) => ({ since: m.lastAttemptedAt ?? m.receivedAt })),
        now,
      ),
  },
  disputes: {
    label: "Disputes that need an answer or a decision",
    href: "/admin/disputes",
    load: async (now) =>
      tally(
        (
          await db.paymentDispute.findMany({
            where: {
              staffDecision: null,
              settledAt: null,
              OR: [{ status: "OPEN" }, { staffReason: { not: null } }],
            },
            select: { createdAt: true, status: true, respondBy: true },
          })
        ).map((d) => ({ since: d.createdAt, due: d.status === "OPEN" ? d.respondBy : null })),
        now,
      ),
  },
  organizations: {
    label: "Applications of studios, colleges and companies",
    href: "/admin/tenants",
    load: async (now) =>
      tally(
        (
          await db.organization.findMany({
            // The same as "pending" in `effective` (`src/lib/auth/tenant-access.ts`).
            where: {
              OR: [
                { status: { in: ["APPLIED", "IN_REVIEW"] } },
                { status: "APPROVED", OR: [{ sellStatus: "PENDING" }, { buyStatus: "PENDING" }] },
              ],
            },
            select: { appliedAt: true },
          })
        ).map((o) => ({ since: o.appliedAt })),
        now,
      ),
  },
  mentors: {
    label: "Applications of mentors",
    href: "/admin/mentors",
    load: async (now) =>
      tally(
        (
          await db.mentorProfile.findMany({
            where: { status: { in: ["APPLIED", "IN_REVIEW"] } },
            select: { appliedAt: true },
          })
        ).map((m) => ({ since: m.appliedAt })),
        now,
      ),
  },
  courses: {
    label: "Courses sent for approval",
    href: "/admin/moderation",
    load: async (now) =>
      tally(
        (
          await db.product.findMany({
            where: { type: "COURSE", status: "IN_REVIEW" },
            // Nothing records when it was sent; its last change is the nearest to it, and the page sorts by it too.
            select: { updatedAt: true },
          })
        ).map((p) => ({ since: p.updatedAt })),
        now,
      ),
  },
  projects: {
    label: "Projects sent for approval",
    href: "/admin/moderation",
    load: async (now) =>
      tally(
        (
          await db.projectVersion.findMany({
            where: { submittedAt: { not: null }, approvedAt: null },
            select: { submittedAt: true },
          })
        ).map((v) => ({ since: v.submittedAt })),
        now,
      ),
  },
  changes: {
    label: "Changes nobody has looked at yet",
    href: "/admin/moderation",
    load: async (now) =>
      tally(
        (await db.contentChange.findMany({ where: { seenAt: null }, select: { firstChangedAt: true } })).map((c) => ({
          since: c.firstChangedAt,
        })),
        now,
      ),
  },
  complaints: {
    label: "Complaints",
    href: "/admin/complaints",
    load: async (now) =>
      tally(
        (
          await db.complaint.findMany({
            where: { status: { in: [...WAITING] } },
            select: { createdAt: true, status: true, acknowledgeBy: true, resolveBy: true },
          })
        ).map((c) => ({ since: c.createdAt, due: c.status === "OPEN" ? c.acknowledgeBy : c.resolveBy })),
        now,
      ),
  },
  privacy: {
    label: "Requests about personal data",
    href: "/admin/privacy",
    load: async (now) =>
      tally(
        (
          await db.privacyRequest.findMany({
            // An erasure in its waiting time is done by the daily job, unless something holds it up.
            where: {
              status: { in: [...OPEN_REQUESTS] },
              OR: [{ kind: { not: "ERASE" } }, { status: "BLOCKED" }, { dueAt: { lt: now } }],
            },
            select: { createdAt: true, dueAt: true },
          })
        ).map((r) => ({ since: r.createdAt, due: r.dueAt })),
        now,
      ),
  },
  reviews: {
    label: "Reviews that are held back or reported",
    href: "/admin/reviews",
    load: async (now) =>
      tally(
        (
          await db.productReview.findMany({
            where: {
              OR: [{ status: "HELD" }, { status: "PUBLISHED", reports: { some: { handledAt: null } } }],
            },
            select: { updatedAt: true },
          })
        ).map((r) => ({ since: r.updatedAt })),
        now,
      ),
  },
  chats: {
    label: "Reported chats",
    href: "/admin/chats",
    load: async (now) =>
      tally(
        (await db.chatReport.findMany({ where: { closedAt: null }, select: { createdAt: true } })).map((r) => ({
          since: r.createdAt,
        })),
        now,
      ),
  },
  portfolios: {
    label: "Hidden portfolios that were changed",
    href: "/admin/portfolios",
    load: async (now) =>
      tally(
        (
          await db.portfolioProfile.findMany({
            where: { hiddenAt: { not: null }, reworkedAt: { not: null }, user: { erasedAt: null } },
            select: { reworkedAt: true },
          })
        ).map((p) => ({ since: p.reworkedAt })),
        now,
      ),
  },
  payouts: {
    label: "Payouts that can be prepared",
    href: "/admin/payouts",
    async load(now) {
      const accounts = await db.ledgerAccount.findMany({
        where: {
          kind: "EARNINGS_PAYABLE",
          ownerKind: { in: ["ORGANIZATION", "MENTOR"] },
          payouts: { none: { status: "DRAFT" } },
        },
        select: { id: true },
      });
      const positions = await payoutPositions(db, accounts.map((a) => a.id), now);
      const count = [...positions.values()].filter((p) => p.eligibleMinor > 0n).length;
      // No day is on record on which it became possible.
      return { count, fresh: 0, since: null, due: null };
    },
  },
  "prepared-payouts": {
    label: "Prepared payouts to pay at the bank",
    href: "/admin/payouts",
    load: async (now) =>
      tally(
        (await db.payout.findMany({ where: { status: "DRAFT" }, select: { createdAt: true } })).map((p) => ({
          since: p.createdAt,
        })),
        now,
      ),
  },
} satisfies Record<string, Queue>;

/** All of it, the longest wait first. What has no day of its own comes last. */
export async function loadStaffWork(now = new Date()): Promise<StaffWork[]> {
  const all = await Promise.all(
    Object.entries(QUEUES).map(async ([key, { label, href, load }]) => ({ key, label, href, ...(await load(now)) })),
  );
  const at = (work: Tally) => work.since?.getTime() ?? Infinity;
  return all.sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)));
}

/** For the menu and the dashboard of one request. */
export const staffWork = cache(() => loadStaffWork());

/** The number for each page of the menu. The dashboard has the sum. */
export function menuNumbers(work: StaffWork[]): Map<string, number> {
  const numbers = new Map<string, number>();
  for (const { href, count } of work) {
    for (const page of [href, "/admin"]) if (count > 0) numbers.set(page, (numbers.get(page) ?? 0) + count);
  }
  return numbers;
}

const NOTICE = "staff-waiting";

/** The words of the daily notice, or null when nothing waits. */
export function staffSummary(work: StaffWork[], now: Date): { title: string; body: string } | null {
  const waiting = work.filter((w) => w.count > 0);
  if (waiting.length === 0) return null;
  const sum = (pick: (w: StaffWork) => number) => waiting.reduce((total, w) => total + pick(w), 0);
  const line = ({ label, count, fresh, since, due }: StaffWork) =>
    [
      `${label}: ${count}`,
      ...(fresh > 0 ? [`new: ${fresh}`] : []),
      ...(since ? [`the oldest from ${formatIstDate(since)}`] : []),
      ...(due ? [due < now ? "past a deadline" : `next deadline ${formatIstDate(due)}`] : []),
    ].join(", ");
  const fresh = sum((w) => w.fresh);
  return {
    title: `Waiting for our team: ${sum((w) => w.count)}${fresh > 0 ? `, new: ${fresh}` : ""}`,
    body: waiting.map(line).join("\n"),
  };
}

/** The daily job: one notice about everything that waits, and none when nothing does. */
export async function tellStaffWhatWaits(now = new Date()) {
  const summary = staffSummary(await loadStaffWork(now), now);
  if (!summary) return { staffToldWhatWaits: 0 };
  return {
    staffToldWhatWaits: await notifyStaffDaily(NOTICE, { category: "PROJECT", ...summary, actionUrl: "/admin" }, now),
  };
}

/** The same by email from nine in the morning, to those who have not read the notice by then. */
export async function staffWaitingEmails(
  day: number,
  window: { dueAt: Date; usefulUntil: Date },
  only?: { aboutId: string; userId?: string },
): Promise<NewReminder[]> {
  const staff = await db.user.findMany({
    where: { id: only?.userId, role: "ADMIN", ...REACHABLE },
    select: { id: true },
  });
  const notices = await db.notification.findMany({
    where: { userId: { in: staff.map((s) => s.id) }, dedupeKey: `${NOTICE}:${isoDay(day)}`, readAt: null },
    select: { userId: true, title: true, body: true, dedupeKey: true },
  });
  return notices.map(({ userId, title, body, dedupeKey }) => ({
    aboutId: userId,
    aboutAt: window.dueAt,
    userId,
    noticeKey: dedupeKey ?? undefined,
    ...window,
    subject: title,
    text: `${body}\n\nOpen the dashboard: ${env.NEXT_PUBLIC_APP_URL}/admin`,
  }));
}
