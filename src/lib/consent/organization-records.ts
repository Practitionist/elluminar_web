import "server-only";

import type { ConsentRecord } from "@/generated/prisma/client";
import { publishedNotice, recordConsent } from "@/lib/consent";
import { ORGANIZATION_NOTICE_BODY, ORGANIZATION_NOTICE_KEY } from "@/lib/consent/organization-notice";
import { db } from "@/lib/db";

const REPORTING_TYPES = ["ENTERPRISE" as const, "UNIVERSITY" as const];

/**
 * The colleges and companies a person is or was in, newest first, each with when they last read the
 * notice of what it can see and whether that was the current text.
 */
export async function loadPersonOrganizations(userId: string) {
  const [memberships, records] = await Promise.all([
    db.membership.findMany({
      where: { userId, organization: { type: { in: REPORTING_TYPES } } },
      orderBy: { createdAt: "desc" },
      select: {
        status: true,
        organization: { select: { id: true, displayName: true, supportEmail: true } },
      },
    }),
    db.consentRecord.findMany({
      where: { userId, purpose: "ORGANIZATION_ACCESS", decision: "GRANTED" },
      orderBy: { recordedAt: "desc" },
      select: { organizationId: true, recordedAt: true, noticeVersion: { select: { body: true } } },
    }),
  ]);
  return memberships.map(({ status, organization }) => {
    const latest = records.find((r) => r.organizationId === organization.id);
    return {
      ...organization,
      left: status === "REMOVED",
      readAt: latest?.recordedAt ?? null,
      upToDate: latest?.noticeVersion.body === ORGANIZATION_NOTICE_BODY,
    };
  });
}

/** Records that a member read the current text. Null when the page showed another one, or to a non-member. */
export async function recordOrganizationNoticeRead(input: {
  userId: string;
  organizationId: string;
  notice: string;
}): Promise<ConsentRecord | null> {
  if (input.notice !== ORGANIZATION_NOTICE_KEY) return null;
  const { userId, organizationId } = input;
  const membership = await db.membership.findFirst({
    where: {
      userId,
      organizationId,
      status: { not: "REMOVED" },
      organization: { type: { in: REPORTING_TYPES } },
    },
    select: { id: true },
  });
  if (!membership) return null;
  const notice = await publishedNotice("ORGANIZATION_ACCESS", ORGANIZATION_NOTICE_BODY);
  return recordConsent(db, {
    userId,
    organizationId,
    purpose: "ORGANIZATION_ACCESS",
    noticeVersionId: notice.id,
    decision: "GRANTED",
  });
}
