import Link from "next/link";

import { Pill } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/auth/session";
import { BUYER } from "@/lib/auth/tenant-access";
import { LISTED_WHERE } from "@/lib/catalog-visibility";
import { isProjectComingSoon } from "@/lib/commerce/project-availability";
import { db } from "@/lib/db";
import { canBeInContract, contractItemWhere } from "@/lib/enterprise/contract-items";
import { takeUpWaitingSeats } from "@/lib/enterprise/roster";
import { licenseFundsMinor, poolBalanceMinor } from "@/lib/enterprise/credit-math";
import { formatMoney } from "@/lib/money";

import { RedeemButton } from "./redeem-button";

export const metadata = { title: "My organisation benefits" };

export default async function LearnOrgPage() {
  const session = await requireUser("/learn/org");
  await takeUpWaitingSeats(session.user);
  const now = new Date();

  // Orgs the learner belongs to, with their active licenses.
  const memberships = await db.membership.findMany({
    where: {
      userId: session.user.id,
      status: "ACTIVE",
      organization: BUYER,
    },
    include: {
      organization: {
        include: {
          licenses: {
            where: { status: "ACTIVE", startsAt: { lte: now }, endsAt: { gte: now } },
            include: {
              seatsAssigned: { where: { userId: session.user.id, status: "ACTIVATED" } },
              redemptions: { select: { amountMinor: true, userId: true, courseId: true, projectId: true } },
              scopeItems: { select: { courseId: true } },
              payments: { where: { status: "CAPTURED" }, select: { amountMinor: true, taxDeductedMinor: true } },
              program: { select: { title: true } },
            },
          },
        },
      },
    },
  });

  const orgs = memberships
    .map((m) => m.organization)
    .filter((t) => t.licenses.length > 0);

  if (orgs.length === 0) {
    return (
      <div className="space-y-6">
        <div className="rounded-2xl border border-border bg-card px-6 py-16 text-center">
          <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
            Organisation benefits
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            When your company or college licenses elluminar, your included
            catalog and credit benefits appear here.
          </p>
        </div>
      </div>
    );
  }

  // Catalog data for redemption listings.
  const [courses, projects, contractCourses] = await Promise.all([
    db.course.findMany({
      where: LISTED_WHERE,
      include: { prices: { where: { active: true, currency: "INR", region: null } } },
      orderBy: { enrollments: { _count: "desc" } },
      take: 100,
    }),
    db.project.findMany({
      where: LISTED_WHERE,
      include: {
        prices: { where: { active: true, currency: "INR", region: null, mentorLevel: null } },
      },
      orderBy: { runs: { _count: "desc" } },
      take: 50,
    }),
    // Asked for apart, so that the ones a contract may include are not lost among the most popular ones of all.
    db.course.findMany({
      where: { ...LISTED_WHERE, AND: [{ OR: orgs.map((o) => contractItemWhere(o.id)) }] },
      select: {
        id: true,
        title: true,
        organizationId: true,
        organization: { select: { isPlatform: true } },
      },
      orderBy: { enrollments: { _count: "desc" } },
      take: 100,
    }),
  ]);

  return (
    <div className="space-y-10">
      <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
        Organisation benefits
      </h1>

      {orgs.map((tenant) =>
        tenant.licenses.map((license) => {
          if (license.kind === "CATALOG") {
            const hasSeat = license.seatsAssigned.length > 0;
            // An explicit scope list with scopeAll unset covers only the listed courses.
            const scopedIds = new Set(license.scopeItems.map((i) => i.courseId));
            const covered = contractCourses.filter(
              (c) => canBeInContract(c, tenant.id) && (license.scopeAll || scopedIds.has(c.id)),
            );
            return (
              <section key={license.id} className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-extrabold">
                    {tenant.displayName} — included catalog
                  </h2>
                  <Pill tone={hasSeat ? "success" : "neutral"}>
                    {hasSeat ? "your seat is active" : "no seat assigned"}
                  </Pill>
                </div>
                {hasSeat ? (
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {covered.map((course) => (
                      <div key={course.id} className="rounded-2xl border border-border bg-card p-4">
                        <p className="line-clamp-2 text-sm font-extrabold">{course.title}</p>
                        <p className="mt-0.5 text-xs font-semibold text-muted-foreground">
                          Included with your seat
                        </p>
                        <Button
                          render={<Link href={`/learn/courses/${course.id}`} />}
                          size="sm"
                          className="mt-3 rounded-full"
                        >
                          Start learning
                        </Button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Ask your admin for a seat on this license.
                  </p>
                )}
              </section>
            );
          }

          if (license.kind === "CREDIT_POOL") {
            const consumed = license.redemptions.reduce((s, c) => s + c.amountMinor, 0n);
            const balance = poolBalanceMinor(licenseFundsMinor(license), consumed);
            const myRedeemedCourseIds = new Set(
              license.redemptions
                .filter((c) => c.userId === session.user.id && c.courseId)
                .map((c) => c.courseId),
            );
            const myRedeemedProjectIds = new Set(
              license.redemptions
                .filter((c) => c.userId === session.user.id && c.projectId)
                .map((c) => c.projectId),
            );
            return (
              <section key={license.id} className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-extrabold">
                    {tenant.displayName} — credit pool
                  </h2>
                  <Pill tone="primary">{formatMoney(balance)} available</Pill>
                </div>
                <p className="text-sm text-muted-foreground">
                  Redeem any course or mentor-guided project — your organisation
                  pays from its prepaid pool.
                </p>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {courses.slice(0, 12).map((course) => {
                    const price = course.prices[0];
                    if (!price) return null;
                    const redeemed = myRedeemedCourseIds.has(course.id);
                    const affordable = balance >= price.amountMinor;
                    return (
                      <div key={course.id} className="rounded-2xl border border-border bg-card p-4">
                        <p className="line-clamp-2 text-sm font-extrabold">{course.title}</p>
                        <p className="mt-0.5 text-xs font-semibold text-muted-foreground">
                          {formatMoney(price.amountMinor)}
                        </p>
                        <div className="mt-3">
                          {redeemed ? (
                            <Button
                              render={<Link href={`/learn/courses/${course.id}`} />}
                              size="sm"
                              variant="outline"
                              className="rounded-full"
                            >
                              Continue
                            </Button>
                          ) : (
                            <RedeemButton
                              licenseId={license.id}
                              itemType="COURSE"
                              courseId={course.id}
                              title={course.title}
                              priceLabel={formatMoney(price.amountMinor)}
                              disabled={!affordable}
                            />
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {projects.slice(0, 6).map((project) => {
                    const price = project.prices[0];
                    if (!price) return null;
                    const redeemed = myRedeemedProjectIds.has(project.id);
                    const affordable = balance >= price.amountMinor;
                    return (
                      <div key={project.id} className="rounded-2xl border border-border bg-card p-4">
                        <div className="flex gap-1.5">
                          <Pill tone="distinction">{project.tier.toLowerCase()}</Pill>
                          <Pill tone="info">mentor-reviewed</Pill>
                        </div>
                        <p className="mt-2 line-clamp-2 text-sm font-extrabold">{project.title}</p>
                        <p className="mt-0.5 text-xs font-semibold text-muted-foreground">
                          {formatMoney(price.amountMinor)}
                        </p>
                        <div className="mt-3">
                          {redeemed ? (
                            <Button
                              render={<Link href="/learn/projects" />}
                              size="sm"
                              variant="outline"
                              className="rounded-full"
                            >
                              Open workspace
                            </Button>
                          ) : isProjectComingSoon(project) ? (
                            <Pill tone="neutral">Coming soon</Pill>
                          ) : (
                            <RedeemButton
                              licenseId={license.id}
                              itemType="PROJECT"
                              projectId={project.id}
                              title={project.title}
                              priceLabel={formatMoney(price.amountMinor)}
                              disabled={!affordable}
                            />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          }

          const hasSeat = license.seatsAssigned.length > 0;
          return (
            <section key={license.id} className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-extrabold">
                  {tenant.displayName} — {license.program?.title ?? "program"}
                </h2>
                <Pill tone={hasSeat ? "success" : "neutral"}>
                  {hasSeat ? "your seat is active" : "no seat assigned"}
                </Pill>
              </div>
              <p className="text-sm text-muted-foreground">
                {hasSeat
                  ? "Your courses and projects appear under your programs once your organisation adds you to a group."
                  : "Ask your admin for a seat on this license."}
              </p>
              {hasSeat ? (
                <Button render={<Link href="/learn/programs" />} size="sm" className="rounded-full">
                  Open your programs
                </Button>
              ) : null}
            </section>
          );
        }),
      )}
    </div>
  );
}
