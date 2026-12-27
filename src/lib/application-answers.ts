import "server-only";

import { env } from "@/env";
import type { Prisma } from "@/generated/prisma/client";
import type { OrganizationDecisionKind } from "@/generated/prisma/enums";
import { rolesWith } from "@/lib/auth/permissions";
import { type OrgSide, tenantHomePath } from "@/lib/auth/tenant-access";
import { BRAND } from "@/lib/brand";
import { db } from "@/lib/db";
import { type NewReminder, queueEmails } from "@/lib/email/outbox";
import { HOW_TO_OBJECT } from "@/lib/learning/mentor-decisions";
import { titleForEmail } from "@/lib/names";
import { notify } from "@/lib/notices";

/**
 * What staff answered to a studio, college, company or mentor that applied: a notice, and an email, because an applicant does
 * not look in every day. Both are written in the transaction of the decision, and the next sweep sends the email.
 */

type Tx = Prisma.TransactionClient;
type Only = { aboutId: string; userId?: string };

/** As long as an outbox row may be tried. */
const USEFUL_MS = 24 * 3_600_000;
const window = (at: Date) => ({ dueAt: at, usefulUntil: new Date(at.getTime() + USEFUL_MS) });
const page = (path: string) => `${env.NEXT_PUBLIC_APP_URL}${path}`;

const APPROVED_NEXT: Record<OrgSide, string> = {
  sell: "You can send courses and projects for approval now. Each goes on sale once we have approved it.",
  buy: "You can ask for a contract now, and then bring in your people.",
};
const REFUSED_NEXT = "If you want us to look at it again, write to us through the contact page.";

/** The words for the owners. `name` is made safe by the caller where it goes into an email. */
function organizationAnswer(
  name: string,
  side: OrgSide,
  { kind, reason }: { kind: OrganizationDecisionKind; reason: string | null },
) {
  switch (kind) {
    case "APPROVED":
      return { title: `${name} is approved`, lines: [APPROVED_NEXT[side]] };
    case "REFUSED":
      return { title: `${name} was not approved`, lines: [`Why: ${reason}`, REFUSED_NEXT] };
    case "SWITCHED_OFF":
      return { title: `${name} was switched off`, lines: [`Why: ${reason}`, REFUSED_NEXT] };
  }
}

/** Stores the decision with its reason and tells the organization's owners. The caller has made sure that it changes something. */
export async function answerOrganization(
  tx: Tx,
  input: {
    organization: { id: string; displayName: string; slug: string; sellStatus: "NONE" | "PENDING" | "APPROVED" | "SUSPENDED" };
    side: OrgSide;
    kind: OrganizationDecisionKind;
    reason: string | null;
    staffId: string;
  },
) {
  const { organization, side, kind, reason, staffId } = input;
  const { id } = await tx.organizationDecision.create({
    data: {
      organizationId: organization.id,
      side: side === "sell" ? "SELL" : "BUY",
      kind,
      reason,
      decidedById: staffId,
    },
  });
  const owners = await tx.membership.findMany({
    where: { organizationId: organization.id, status: "ACTIVE", role: { in: rolesWith("application.view") } },
    select: { userId: true },
  });
  const { title, lines } = organizationAnswer(organization.displayName, side, { kind, reason });
  await notify(
    tx,
    owners.map(({ userId }) => ({
      userId,
      kind: "application" as const,
      category: "CONTENT" as const,
      title,
      body: lines.join("\n"),
      actionUrl: kind === "APPROVED" ? tenantHomePath(organization) : "/onboarding",
      dedupeKey: `organization-decided:${id}`,
    })),
  );
  const now = new Date();
  await queueEmails("organization-decided", await organizationDecidedEmails(now, { aboutId: id }, tx), tx);
}

/** Queued with the decision only. Not wanted any more once a newer one was made. */
export async function organizationDecidedEmails(_now: Date, only?: Only, client: Tx = db): Promise<NewReminder[]> {
  if (!only) return [];
  const decision = await client.organizationDecision.findUnique({
    where: { id: only.aboutId },
    include: {
      organization: {
        select: {
          slug: true,
          displayName: true,
          sellStatus: true,
          decisions: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1, select: { id: true } },
          memberships: {
            where: { userId: only.userId, status: "ACTIVE", role: { in: rolesWith("application.view") } },
            select: { userId: true },
          },
        },
      },
    },
  });
  if (!decision || decision.organization.decisions[0]?.id !== decision.id) return [];
  const { id, organization, createdAt } = decision;
  const { title, lines } = organizationAnswer(
    titleForEmail(organization.displayName),
    decision.side === "SELL" ? "sell" : "buy",
    decision,
  );
  const link = page(decision.kind === "APPROVED" ? tenantHomePath(organization) : "/onboarding");
  return organization.memberships.map(({ userId }) => ({
    aboutId: id,
    aboutAt: createdAt,
    userId,
    noticeKey: `organization-decided:${id}`,
    ...window(createdAt),
    subject: `Your application: ${title}`,
    text: [`${title}.`, `See where it stands: ${link}`, ...lines].join("\n\n"),
  }));
}

/** Queues the answer to somebody who applied to be a mentor. The notice is `vetMentor`'s own. */
export async function emailMentorAnswer(tx: Tx, mentorProfileId: string): Promise<void> {
  await queueEmails("mentor-decided", await mentorDecidedEmails(new Date(), { aboutId: mentorProfileId }, tx), tx);
}

/** Of the notice, so that the daily summary leaves the email out once the notice was read. */
export const mentorAnswerKey = (mentorProfileId: string, at: Date) => `mentor-decided:${mentorProfileId}:${at.getTime()}`;

/** Queued with the answer only: a mentor who is paused or suspended later gets a notice, not this. */
export async function mentorDecidedEmails(_now: Date, only?: Only, client: Tx = db): Promise<NewReminder[]> {
  if (!only) return [];
  const profile = await client.mentorProfile.findFirst({
    where: { id: only.aboutId, userId: only.userId, status: { in: ["ACTIVE", "REFUSED"] }, vettedAt: { not: null } },
    select: { id: true, userId: true, status: true, vettedAt: true, decisionReason: true },
  });
  if (!profile) return [];
  const approved = profile.status === "ACTIVE";
  const at = profile.vettedAt!;
  return [
    {
      aboutId: profile.id,
      aboutAt: at,
      userId: profile.userId,
      noticeKey: mentorAnswerKey(profile.id, at),
      ...window(at),
      subject: approved ? "You are approved as a mentor" : "Your application to be a mentor",
      text: [
        approved
          ? `You are approved as a mentor on ${BRAND.name}. Projects to review come to your mentor desk.`
          : `We did not approve your application to be a mentor on ${BRAND.name}.`,
        `See where it stands: ${page("/mentor")}`,
        ...(approved ? [] : [`The reason: ${profile.decisionReason}`, HOW_TO_OBJECT]),
      ].join("\n\n"),
    },
  ];
}
