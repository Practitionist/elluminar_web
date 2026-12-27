import Link from "next/link";

import type { ConsentDecision, ConsentPurpose } from "@/generated/prisma/enums";
import { requireUser } from "@/lib/auth/session";
import { isConsentGranted } from "@/lib/consent/current";
import { CONTENT_NAME_NOTICE } from "@/lib/consent/notices";
import { loadOwnNaming } from "@/lib/content-names";
import { db } from "@/lib/db";
import { formatIstDateTime } from "@/lib/ist";
import { portfoliosOn } from "@/lib/portfolio/switch";

import { AccountSection } from "../section";
import { ContentNameChoice } from "./content-name-choice";
import { WithdrawMarketingButton } from "./withdraw-marketing-button";
import { WithdrawRecordingButton } from "./withdraw-recording-button";

export const metadata = { title: "Consent" };

const PURPOSES: Record<ConsentPurpose, string> = {
  TERMS_OF_USE: "Terms of Service",
  PRIVACY_NOTICE: "Privacy Policy",
  SESSION_RECORDING: "Recording of a live session",
  SESSION_REPLAY: "Screen replay for fixing problems",
  MARKETING_EMAIL: "Marketing email",
  MENTOR_NAME_PUBLIC: "Your name on students' credentials",
  ORGANIZATION_ACCESS: "What a college or company can see",
  CONTENT_NAME_PUBLIC: "Your name on courses and projects",
  REVIEW_NAME_PUBLIC: "Your short name on your reviews",
  PORTFOLIO_PUBLIC: "Your portfolio page",
};
const DECISIONS: Record<ConsentDecision, string> = {
  GRANTED: "Agreed",
  DECLINED: "Declined",
  WITHDRAWN: "Withdrawn",
};

export default async function ConsentPage() {
  const { user } = await requireUser("/account/consent");
  const records = await db.consentRecord.findMany({
    where: { userId: user.id },
    orderBy: { recordedAt: "desc" },
    include: {
      noticeVersion: { select: { version: true, body: true } },
      organization: { select: { displayName: true } },
      liveSession: { select: { id: true, title: true } },
    },
  });
  const portfolio = await portfoliosOn();
  const naming = await loadOwnNaming(user.id);
  const marketing = records.filter((r) => r.purpose === "MARKETING_EMAIL");
  const recorded = [
    ...Map.groupBy(
      records.filter((r) => r.purpose === "SESSION_RECORDING"),
      (r) => r.liveSessionId,
    ).values(),
  ].flatMap((answers) =>
    isConsentGranted(answers) && answers[0]!.liveSession ? [answers[0]!.liveSession] : [],
  );

  return (
    <>
      <AccountSection title="Marketing email">
        {marketing.length > 0 && isConsentGranted(marketing) ? (
          <>
            <p className="text-sm">You agreed to get marketing email from us.</p>
            <WithdrawMarketingButton />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            You have not agreed to marketing email, so there is nothing to turn off.
          </p>
        )}
      </AccountSection>
      {naming ? (
        <AccountSection title="Your name on courses and projects">
          <p className="text-sm text-muted-foreground">{CONTENT_NAME_NOTICE}</p>
          {naming.pages.length > 0 ? (
            <div className="text-sm">
              <p>A studio has named you on these public pages:</p>
              <ul className="mt-1 list-disc pl-5">
                {naming.pages.map((p) => (
                  <li key={p.id}>
                    {p.title}, {p.studio}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <ContentNameChoice shown={naming.shown} />
        </AccountSection>
      ) : null}
      {isConsentGranted(records.filter((r) => r.purpose === "REVIEW_NAME_PUBLIC")) ? (
        <AccountSection title="Your short name on your reviews">
          <p className="text-sm text-muted-foreground">
            At least one of your reviews shows it. Take the tick away on{" "}
            <Link href="/learn/reviews" className="font-semibold text-primary hover:underline">
              the review
            </Link>
            , and your name disappears from it.
          </p>
        </AccountSection>
      ) : null}
      {portfolio && isConsentGranted(records.filter((r) => r.purpose === "PORTFOLIO_PUBLIC")) ? (
        <AccountSection title="Your portfolio page">
          <p className="text-sm text-muted-foreground">
            Others can open it. You can hide it at any time on{" "}
            <Link href="/learn/portfolio" className="font-semibold text-primary hover:underline">
              your portfolio
            </Link>
            .
          </p>
        </AccountSection>
      ) : null}
      {recorded.length > 0 ? (
        <AccountSection title="Classes you agreed to be recorded in">
          <p className="text-sm text-muted-foreground">
            If you take it back, the recording is hidden until the studio has cut you out or checked
            that you are not in it.
          </p>
          <ul className="space-y-2">
            {recorded.map((session) => (
              <li key={session.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="min-w-0 break-words">{session.title}</span>
                <WithdrawRecordingButton liveSessionId={session.id} />
              </li>
            ))}
          </ul>
        </AccountSection>
      ) : null}
      <AccountSection
        title="What you agreed to"
        description={
          <>
            Each answer is kept with the exact words you were shown. Read the current{" "}
            <Link href="/terms" className="font-semibold text-primary hover:underline">
              Terms
            </Link>{" "}
            and{" "}
            <Link href="/privacy" className="font-semibold text-primary hover:underline">
              Privacy Policy
            </Link>
            . To withdraw from them or close your account, use the{" "}
            <Link href="/complaints" className="font-semibold text-primary hover:underline">
              complaints page
            </Link>
            .
          </>
        }
      >
        {records.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing recorded yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {records.map((r) => (
              <li key={r.id} className="space-y-1 py-3">
                <div className="text-sm font-bold">
                  {r.organization
                    ? `What ${r.organization.displayName} can see: ${r.decision === "DECLINED" ? "shown, and you declined its invitation" : "read"}`
                    : `${PURPOSES[r.purpose]}: ${DECISIONS[r.decision].toLowerCase()}`}
                </div>
                <div className="text-xs text-muted-foreground">
                  Version {r.noticeVersion.version}, {formatIstDateTime(r.recordedAt)}
                </div>
                <details className="text-xs text-muted-foreground">
                  <summary className="cursor-pointer">What you were shown</summary>
                  <p className="mt-1 whitespace-pre-line">{r.noticeVersion.body}</p>
                </details>
              </li>
            ))}
          </ul>
        )}
      </AccountSection>
    </>
  );
}
