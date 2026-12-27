import { GradientThumb, SectionEyebrow, SectionHeading } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { getSession } from "@/lib/auth/session";
import { getActiveSubscriptionWithPlan } from "@/lib/commerce/entitlements";
import { OWN_LIST_PRICE } from "@/lib/commerce/list-price";
import { getGstRateBps } from "@/lib/commerce/pricing";
import { PROJECT_REFUND_TERMS } from "@/lib/commerce/refund-terms";
import { db } from "@/lib/db";
import { whatIsOnSale } from "@/lib/launch";
import { planDisplayName, planHighlights } from "@/lib/marketing/plan-highlights";
import { formatMoney } from "@/lib/money";
import { learnerEntitlementsFromPlan } from "@/lib/validation/entitlements";
import Link from "next/link";

import { PricingPlans, type PricingPlanData } from "./pricing-plans";

export const metadata = { title: "Pricing" };

const SOON = "Launching soon · pricing announced at launch";

// What can be bought one at a time. `sold` says what has to be on sale for it. No prices here: each published course and
// project shows its own price from the database.
const ALACARTE = [
  {
    badge: "Single course",
    sold: "courses",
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
    sold: "projects",
    title: "Mentor-reviewed project",
    desc: "A real brief, rubric-based review by a mentor, and a credential anyone can verify.",
    features: [
      "Milestones with mentor checkpoints",
      "A credential with a public page, once you pass",
    ],
    cta: "Browse projects",
    href: "/projects",
    dark: false,
    featured: true,
  },
  {
    badge: "Planned",
    sold: null,
    title: "Follow a role path",
    desc: "Courses and projects for one role, taken in order. This isn't available yet.",
    features: ["Sequenced courses and projects"],
    cta: "Browse projects",
    href: "/projects",
    dark: true,
    featured: false,
  },
] as const;

const PRICING_FAQ = [
  {
    q: "What will it cost?",
    a: "Anything shown with a price on this site is what checkout charges. What has no price yet gets one when it goes on sale.",
  },
  {
    q: "Do I need a subscription to earn a credential?",
    a: "No. Projects can be bought on their own.",
  },
  {
    q: "What's your refund policy?",
    a: `Courses and cohort seats have a refund window that is shown on the order (14 days unless the course says otherwise). ${PROJECT_REFUND_TERMS} The refund policy has the full rules.`,
  },
  {
    q: "Do credentials expire?",
    a: "No. A credential keeps its public page if you stop subscribing. It can be revoked for a confirmed integrity violation.",
  },
];

export default async function PricingPage() {
  const session = await getSession();
  const [onSaleNow, plans, currentSub] = await Promise.all([
    whatIsOnSale(),
    db.subscriptionPlan.findMany({
      where: { audience: "LEARNER", product: { status: "PUBLISHED" } },
      orderBy: { position: "asc" },
      include: {
        product: { select: { title: true, slug: true, prices: { where: OWN_LIST_PRICE } } },
      },
    }),
    session ? getActiveSubscriptionWithPlan(session.user.id) : null,
  ]);

  const planData: PricingPlanData[] = plans.map((plan) => {
    const monthly = plan.product.prices.find((p) => p.interval === "MONTHLY");
    const annual = plan.product.prices.find((p) => p.interval === "ANNUAL");
    const ent = learnerEntitlementsFromPlan(plan);
    const { slug: code, title } = plan.product;
    const current = currentSub?.plan.product.slug;
    return {
      code,
      name: planDisplayName(title),
      tagline: plan.tagline,
      monthly: monthly ? formatMoney(monthly.amountMinor) : null,
      annualTotal: annual ? formatMoney(annual.amountMinor) : null,
      annualPerMonth: annual ? formatMoney(annual.amountMinor / 12n) : null,
      highlights: planHighlights(code, ent),
      isCurrent: current === code,
      hasAnnual: Boolean(annual),
      disabled: Boolean(currentSub) && current !== code,
      popular: code === "MENTOR",
      dark: code === "CAREER",
    };
  });

  const onSale = planData.some((p) => p.monthly || p.annualTotal);
  const taxNote = onSale && (await getGstRateBps()) > 0 ? "Prices include GST. " : "";

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-14">
      <div className="mx-auto flex max-w-2xl flex-col items-center space-y-4 text-center">
        <SectionEyebrow>Pricing</SectionEyebrow>
        <SectionHeading as="h1">
          Pay for the <span className="text-primary italic">proof</span>, not the
          promise
        </SectionHeading>
        <p className="text-muted-foreground">
          Buy one course or project at a time. Memberships are optional. Refund
          rules in writing.
        </p>
      </div>

      <PricingPlans plans={planData} signedIn={Boolean(session)} />

      <p className="mt-6 text-center text-xs font-semibold text-muted-foreground">
        {onSale
          ? `${taxNote}A plan renews by itself, every month or every year, at its price until you cancel it under Billing. A cancelled plan keeps access to the end of the paid period.`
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
            Mentor-reviewed projects, the ones that end in a verifiable
            credential, are bought on their own when you&apos;re ready.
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
                  {item.sold && onSaleNow[item.sold] ? "Each one shows its price on its page" : SOON}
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
