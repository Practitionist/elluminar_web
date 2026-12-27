import Link from "next/link";

import { PayoutList, Pill } from "@/components/shared";
import { mentorApplication } from "@/lib/applications";
import { OPEN_STUDIO_PATH } from "@/components/marketing/teach-paths";
import { requireUser } from "@/lib/auth/session";
import { ledgerAccountBalances } from "@/lib/commerce/ledger";
import { payeePayouts } from "@/lib/commerce/payout-lines";
import { hasConsent } from "@/lib/consent";
import { MENTOR_NAME_NOTICE } from "@/lib/consent/notices";
import { db } from "@/lib/db";
import { formatIstDate } from "@/lib/ist";
import { loadOwedReviews, reviewDaysLate } from "@/lib/learning/due-dates";
import { kickoffState } from "@/lib/learning/kickoff-call";
import { isPastDue, isStartedRun, isUnfinishedRun, isWorkingMentor } from "@/lib/learning/project-runs";
import { formatMoney } from "@/lib/money";

import { MentorNameChoice } from "./mentor-name-choice";
import { MentorApplyForm } from "./mentor-apply-form";

export const metadata = { title: "Mentor workspace" };

export default async function MentorDashboardPage() {
  const session = await requireUser("/mentor");

  const profile = await db.mentorProfile.findUnique({
    where: { userId: session.user.id },
    include: {
      assignments: {
        where: { unassignedAt: null },
        include: {
          projectRun: {
            include: {
              project: { select: { product: { select: { title: true } }, tier: true } },
              user: { select: { name: true } },
            },
          },
        },
      },
      ledgerAccounts: { include: { payouts: payeePayouts } },
    },
  });

  if (!profile) {
    return (
      <div className="mx-auto max-w-xl space-y-6">
        <div>
          <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
            Become a mentor
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Review real projects, guide students through checkpoints and get paid
            for the reviews you do.
          </p>
        </div>
        <MentorApplyForm />
        <p className="text-sm text-muted-foreground">
          Would you rather teach a course or write a project?{" "}
          <Link href={OPEN_STUDIO_PATH} className="font-bold text-primary hover:underline">
            Open your studio
          </Link>
        </p>
      </div>
    );
  }

  if (!isWorkingMentor(profile.status)) {
    const application = mentorApplication(profile.status, profile.decisionReason);
    return (
      <div className="mx-auto max-w-xl space-y-3 py-12 text-center">
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
          {application.label === "Under review" ? "Application received" : "Mentor desk"}
        </h1>
        <Pill tone={application.tone}>{application.label}</Pill>
        <p className="text-muted-foreground">{application.next}</p>
        {application.tone === "neutral" ? (
          <Link href="/contact" className="text-sm font-bold text-primary hover:underline">
            Contact us
          </Link>
        ) : null}
      </div>
    );
  }

  const nameShown = await hasConsent({ userId: profile.userId, purpose: "MENTOR_NAME_PUBLIC" });
  const now = new Date();
  const owed = await loadOwedReviews(now, { mentorUserId: profile.userId });

  const earningsAccount = profile.ledgerAccounts.find(
    (a) => a.kind === "EARNINGS_PAYABLE" && a.currency === "INR",
  );
  const balanceMinor = earningsAccount
    ? (await ledgerAccountBalances(db, [earningsAccount.id])).get(earningsAccount.id)
    : undefined;

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
            Mentor workspace
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {profile.headline} · {profile.level.toLowerCase()} ·{" "}
            {profile.assignments.filter((a) => isUnfinishedRun(a.projectRun.status)).length}/
            {profile.maxActiveRuns} active
          </p>
        </div>
        {balanceMinor !== undefined ? (
          <div className="rounded-2xl border border-border bg-card px-5 py-3 text-right">
            <p className="text-[11px] font-bold text-muted-foreground">
              Earnings balance
            </p>
            <p className="text-xl font-extrabold">
              {formatMoney(balanceMinor)}
            </p>
          </div>
        ) : null}
      </div>
      {profile.status === "PAUSED" ? (
        <p className="rounded-2xl border border-border bg-card px-5 py-4 text-sm">
          <span className="font-bold">You are paused.</span> {mentorApplication("PAUSED").next}
        </p>
      ) : null}

      <section>
        <h2 className="text-base font-extrabold">Reviews waiting on you</h2>
        <p className="mb-3 mt-1 text-sm text-muted-foreground">
          The one due first is at the top. Each is due 3 days after the work came in. After that the
          student&apos;s due date moves by the days they wait.
        </p>
        {owed.length === 0 ? (
          <div className="rounded-2xl border border-border bg-card px-6 py-8 text-center text-sm text-muted-foreground">
            All caught up 🎉
          </div>
        ) : (
          <div className="space-y-2.5">
            {owed.map((r) => {
              const late = reviewDaysLate(r.dueAt, now) > 0;
              return (
                <Link
                  key={r.projectRunId}
                  href={`/mentor/instances/${r.projectRunId}`}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-card px-5 py-4 text-sm transition-colors hover:border-primary/40"
                >
                  <div>
                    <span className="font-extrabold">
                      {r.title}
                    </span>
                    <span className="text-muted-foreground">
                      {" "}
                      · {r.student.name} · {r.what}
                    </span>
                  </div>
                  <Pill tone={late ? "destructive" : "distinction"}>
                    {late ? "late, was due" : "due"} {formatIstDate(r.dueAt)}
                  </Pill>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-3 text-base font-extrabold">Active assignments</h2>
        {profile.assignments.length === 0 ? (
          <div className="rounded-2xl border border-border bg-card px-6 py-8 text-center text-sm text-muted-foreground">
            None yet — you&apos;ll be matched as purchases come in.
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {profile.assignments.map((a) => (
              <Link
                key={a.id}
                href={`/mentor/instances/${a.projectRunId}`}
                className="rounded-2xl border border-border bg-card p-5 transition-all hover:-translate-y-0.5 hover:shadow-md"
              >
                <div className="flex items-center gap-2">
                  <Pill tone="distinction" className="px-2 py-0.5 text-[10px]">
                    {a.projectRun.project.tier.toLowerCase()}
                  </Pill>
                  <Pill tone="neutral" className="px-2 py-0.5 text-[10px]">
                    {a.projectRun.status.toLowerCase().replace(/_/g, " ")}
                  </Pill>
                  {!a.kickoffUrl &&
                  isStartedRun(a.projectRun.status) &&
                  ["upcoming", "open"].includes(kickoffState(a.projectRun, new Date())) ? (
                    <Pill tone="destructive" className="px-2 py-0.5 text-[10px]">
                      add a meeting link
                    </Pill>
                  ) : null}
                </div>
                <div className="mt-2 text-sm font-extrabold">
                  {a.projectRun.project.product.title}
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Student: {a.projectRun.user.name}
                  {a.projectRun.dueAt && isStartedRun(a.projectRun.status)
                    ? ` · ${isPastDue(a.projectRun.dueAt, now) ? "past its due date," : "due"} ${formatIstDate(a.projectRun.dueAt)}`
                    : ""}
                </p>
              </Link>
            ))}
          </div>
        )}
      </section>

      {earningsAccount && earningsAccount.payouts.length > 0 ? (
        <section>
          <h2 className="text-base font-extrabold">Payouts</h2>
          <p className="mb-3 mt-1 text-sm text-muted-foreground">
            Open one to see the reviews it pays for.
          </p>
          <PayoutList payouts={earningsAccount.payouts} />
        </section>
      ) : null}

      <section className="rounded-2xl border border-border bg-card p-5 text-sm">
        <h2 className="text-base font-extrabold">Your name on credentials</h2>
        <p className="mt-2 text-muted-foreground">{MENTOR_NAME_NOTICE}</p>
        <MentorNameChoice shown={nameShown} />
      </section>
    </div>
  );
}
