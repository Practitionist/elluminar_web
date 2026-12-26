import { GradientThumb, SectionEyebrow, SectionHeading } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { getSession } from "@/lib/auth/session";
import { getActiveSubscriptionWithPlan } from "@/lib/commerce/entitlements";
import { db } from "@/lib/db";
import { formatMoney } from "@/lib/money";
import {
  learnerEntitlementsFromPlan,
  type LearnerEntitlements,
} from "@/lib/validation/entitlements";
import Link from "next/link";

import { PricingPlans, type PricingPlanData } from "./pricing-plans";

export const metadata = { title: "Pricing" };

function tierHighlights(
  code: string,
  ent: LearnerEntitlements,
) {
  if (code === "FREE") {
    return [
      "Browse the full marketplace",
      "Buy any course or project à la carte",
      "Free preview lessons",
      "14-day refund window",
    ];
  }
  const items: string[] = [];
  if (ent.libraryAccess) items.push("Full self-paced library");
  if (ent.cohortAccess === "REPLAY") items.push("Cohort replay access");
  if (ent.cohortAccess === "INCLUDED") items.push("Live cohorts included");
  if (ent.cohortAccess === "PRIORITY")
    items.push("Live cohorts included, priority seats");
  if (ent.sprintCreditsPerMonth > 0)
    items.push(`${ent.sprintCreditsPerMonth} Sprint project credit/mo`);
  if (ent.capstoneDiscountBps > 0)
    items.push(`${ent.capstoneDiscountBps / 100}% off Capstone projects`);
  if (ent.alaCarteDiscountBps > 0)
    items.push(`${ent.alaCarteDiscountBps / 100}% off à la carte`);
  if (ent.priorityMentorMatching) items.push("Priority mentor matching");
  // hiringVisibility and placementSupport are not listed: no hiring partner or
  // placement service exists yet, so advertising them would mislead (issue #37).
  if (ent.portfolioTier === "VERIFIED")
    items.push("Verified proof-of-work portfolio");
  return items;
}

// What can be bought one at a time. No prices here: each published course and
// project shows its own price from the database.
const ALACARTE = [
  {
    badge: "Single course",
    title: "Buy one course",
    desc: "One course, when you don't want a subscription.",
    features: ["Access to the course you buy", "Completion certificate"],
    cta: "Browse courses",
    href: "/courses",
    dark: false,
    featured: false,
  },
  {
    badge: "Verifiable credential",
    title: "Mentor-reviewed project",
    desc: "A real brief, rubric-based review by a mentor, and a credential anyone can verify.",
    features: [
      "Milestones with mentor checkpoints",
      "Verifiable credential",
      "Public portfolio entry",
    ],
    cta: "Browse projects",
    href: "/projects",
    dark: false,
    featured: true,
  },
  {
    badge: "Career path",
    title: "Follow a role path",
    desc: "Courses and projects for one role, taken in order.",
    features: [
      "Sequenced courses and projects",
      "Credentials for the projects you pass",
    ],
    cta: "Browse projects",
    href: "/projects",
    dark: true,
    featured: false,
  },
];

const PRICING_FAQ = [
  {
    q: "What will it cost?",
    a: "Prices are announced at launch. Anything shown with a price on this site is what checkout charges.",
  },
  {
    q: "Do I need a subscription to earn a credential?",
    a: "No. Projects can be bought on their own.",
  },
  {
    q: "What's your refund policy?",
    a: "Most purchases have a 14-day refund window, and projects are refundable only before your mentor kickoff. The refund policy has the full rules.",
  },
  {
    q: "Do credentials expire?",
    a: "Credentials stay publicly verifiable even if you stop subscribing. They can be revoked for confirmed integrity violations.",
  },
];

export default async function PricingPage() {
  const session = await getSession();
  const [plans, currentSub] = await Promise.all([
    db.subscriptionPlan.findMany({
      where: { audience: "LEARNER", active: true },
      orderBy: { sort: "asc" },
      include: {
        prices: { where: { currency: "INR", region: null, active: true } },
      },
    }),
    session ? getActiveSubscriptionWithPlan(session.user.id) : null,
  ]);

  const planData: PricingPlanData[] = plans.map((plan) => {
    const monthly = plan.prices.find((p) => p.interval === "MONTHLY");
    const annual = plan.prices.find((p) => p.interval === "ANNUAL");
    const ent = learnerEntitlementsFromPlan(plan);
    return {
      code: plan.code,
      name: plan.name,
      tagline: plan.tagline,
      monthly: monthly ? formatMoney(monthly.amountMinor) : null,
      annualTotal: annual ? formatMoney(annual.amountMinor) : null,
      annualPerMonth: annual ? formatMoney(annual.amountMinor / 12n) : null,
      highlights: tierHighlights(plan.code, ent),
      isCurrent: currentSub?.plan.code === plan.code,
      hasAnnual: Boolean(annual),
      disabled: Boolean(currentSub) && currentSub?.plan.code !== plan.code,
      popular: plan.code === "MENTOR",
      dark: plan.code === "CAREER",
    };
  });

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-14">
      <div className="mx-auto flex max-w-2xl flex-col items-center space-y-4 text-center">
        <SectionEyebrow>Pricing</SectionEyebrow>
        <SectionHeading as="h1">
          Pay for the <span className="text-primary italic">proof</span>, not the
          promise
        </SectionHeading>
        <p className="text-muted-foreground">
          A subscription for the learning. Pay-as-you-go for the projects and
          credentials that get verified. Refund rules in writing.
        </p>
      </div>

      <PricingPlans plans={planData} signedIn={Boolean(session)} />

      <p className="mt-6 text-center text-xs font-semibold text-muted-foreground">
        {planData.some((p) => p.monthly || p.annualTotal)
          ? "Prices include GST. A cancelled plan keeps access to the end of the paid period."
          : "Paid plans are not on sale yet. Pricing is announced at launch."}
      </p>

      {/* À la carte */}
      <div className="mt-20">
        <div className="mx-auto max-w-2xl text-center">
          <div className="flex justify-center">
            <SectionEyebrow tone="distinction">Pay as you go</SectionEyebrow>
          </div>
          <SectionHeading className="mt-4">
            Courses &amp; projects, one at a time
          </SectionHeading>
          <p className="mt-3 text-muted-foreground">
            A subscription covers the learning. Mentor-reviewed projects — the
            ones that end in a verifiable credential — are bought when you&apos;re
            ready.
          </p>
        </div>

        <div className="mt-10 grid items-stretch gap-5 lg:grid-cols-3">
          {ALACARTE.map((item) => (
            <div
              key={item.title}
              className={cnCard(item.dark, item.featured)}
            >
              <GradientThumb
                keyer={item.title}
                variant={item.dark ? "dark" : "light"}
                className="h-28"
                topLeft={
                  <span className="rounded-full bg-foreground/70 px-2.5 py-1 text-[11px] font-bold text-background">
                    {item.badge}
                  </span>
                }
              />
              <div className="flex flex-1 flex-col p-6">
                <div
                  className={
                    item.dark ? "text-lg font-extrabold text-ink-foreground" : "text-lg font-extrabold"
                  }
                >
                  {item.title}
                </div>
                <p
                  className={
                    item.dark
                      ? "mt-1.5 text-sm text-ink-muted"
                      : "mt-1.5 text-sm text-muted-foreground"
                  }
                >
                  {item.desc}
                </p>
                <div
                  className={
                    item.dark
                      ? "mt-4 text-xs font-semibold text-emerald-400"
                      : "mt-4 text-xs font-semibold text-primary"
                  }
                >
                  Launching soon · pricing announced at launch
                </div>
                <ul
                  className={
                    item.dark
                      ? "mt-4 space-y-2 text-sm text-ink-foreground/85"
                      : "mt-4 space-y-2 text-sm text-muted-foreground"
                  }
                >
                  {item.features.map((f) => (
                    <li key={f} className="flex items-start gap-2">
                      <span
                        className={
                          item.dark ? "text-emerald-400" : "text-success"
                        }
                      >
                        ✓
                      </span>
                      {f}
                    </li>
                  ))}
                </ul>
                <Button
                  render={<Link href={item.href} />}
                  className={
                    item.dark || item.featured
                      ? "mt-5 w-full rounded-full font-bold"
                      : "mt-5 w-full rounded-full bg-transparent font-bold text-foreground ring-1 ring-border ring-inset hover:bg-muted"
                  }
                >
                  {item.cta}
                </Button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Pricing FAQ */}
      <div className="mt-16">
        <SectionHeading className="text-center">
          Questions, answered
        </SectionHeading>
        <div className="mx-auto mt-8 grid max-w-4xl gap-3 md:grid-cols-2">
          {PRICING_FAQ.map((f) => (
            <div
              key={f.q}
              className="rounded-2xl border border-border bg-card p-5"
            >
              <div className="text-sm font-extrabold">{f.q}</div>
              <p className="mt-2 text-sm text-muted-foreground">{f.a}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function cnCard(dark: boolean, featured: boolean) {
  const base =
    "flex flex-col overflow-hidden rounded-3xl transition-all duration-300 hover:-translate-y-1";
  if (dark) return `${base} bg-ink text-ink-foreground`;
  if (featured)
    return `${base} border-2 border-primary/30 bg-card shadow-xl shadow-primary/10`;
  return `${base} border border-border bg-card`;
}
