import Link from "next/link";

import { Pill, type PillTone } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { MentorStatus } from "@/generated/prisma/enums";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { formatIstDate } from "@/lib/ist";
import { ACTIVE_ASSIGNMENT_WHERE } from "@/lib/learning/mentor-assignments";

import { MentorControls, MentorVetButtons } from "./mentor-vet-buttons";

export const metadata = { title: "Mentors" };

/** The states of the list. Applications wait above it. */
const STATES = {
  active: ["ACTIVE", "active", "success"],
  paused: ["PAUSED", "paused", "distinction"],
  suspended: ["SUSPENDED", "suspended", "destructive"],
  refused: ["REFUSED", "refused", "neutral"],
} as const satisfies Record<string, readonly [MentorStatus, string, PillTone]>;
const LISTED = Object.values(STATES).map(([status]) => status);
const SHOWN = 100;

const one = (value: string | string[] | undefined) => (typeof value === "string" ? value.trim() : "");

/** Staff decide on applications, and look after everybody who mentors or was refused. */
export default async function AdminMentorsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[]; state?: string | string[] }>;
}) {
  await requirePlatformAdmin();
  const params = await searchParams;
  const q = one(params.q);
  const state = Object.hasOwn(STATES, one(params.state)) ? (one(params.state) as keyof typeof STATES) : null;
  const person = { select: { id: true, name: true, email: true, banned: true } } as const;
  const [applicants, mentors] = await Promise.all([
    db.mentorProfile.findMany({
      where: { status: { in: ["APPLIED", "IN_REVIEW"] } },
      orderBy: { appliedAt: "asc" },
      include: { user: person },
    }),
    db.mentorProfile.findMany({
      where: {
        status: state ? STATES[state][0] : { in: LISTED },
        ...(q && {
          OR: [
            { user: { name: { contains: q, mode: "insensitive" } } },
            { user: { email: { contains: q, mode: "insensitive" } } },
            { headline: { contains: q, mode: "insensitive" } },
          ],
        }),
      },
      orderBy: [{ appliedAt: "desc" }, { id: "desc" }],
      take: SHOWN,
      include: { user: person, _count: { select: { assignments: { where: ACTIVE_ASSIGNMENT_WHERE } } } },
    }),
  ]);
  const filter = (name: string, value: string) => {
    const query = new URLSearchParams({ ...(q && { q }), ...(value && { state: value }) }).toString();
    const chosen = (state ?? "") === value;
    return (
      <Link
        key={name}
        href={`/admin/mentors${query && `?${query}`}`}
        aria-current={chosen ? "page" : undefined}
        className={chosen ? "font-extrabold underline underline-offset-4" : "text-muted-foreground hover:underline"}
      >
        {name}
      </Link>
    );
  };

  return (
    <div className="space-y-8">
      <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">Mentors</h1>

      <section className="space-y-3">
        <h2 className="text-base font-extrabold">Applications</h2>
        {applicants.length === 0 ? <p className="text-sm text-muted-foreground">No pending applications.</p> : null}
        <ul className="space-y-3">
          {applicants.map((m) => (
            <li key={m.id} className="space-y-3 rounded-2xl border border-border p-5 text-sm">
              <div>
                <p className="font-bold break-words">{m.user.name}</p>
                <p className="text-xs break-words text-muted-foreground">
                  {m.user.email}. Applied on {formatIstDate(m.appliedAt)}.
                </p>
              </div>
              <div>
                <p className="font-semibold break-words">{m.headline}</p>
                <p className="break-words whitespace-pre-line text-muted-foreground">{m.bio}</p>
              </div>
              <div className="flex flex-wrap gap-1">
                {m.expertiseTags.map((t) => (
                  <Pill key={t}>{t}</Pill>
                ))}
              </div>
              <MentorVetButtons mentorProfileId={m.id} level={m.level} />
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-extrabold">All mentors</h2>
        <p className="text-sm text-muted-foreground">
          A paused mentor keeps their students and gets no new ones. A suspended one loses them all at once. The fees agreed for
          a project never change.
        </p>
        <form className="flex flex-wrap items-end gap-2">
          <div className="space-y-1.5">
            <Label htmlFor="mentor-q">Name, email address or headline</Label>
            <Input id="mentor-q" name="q" defaultValue={q} className="w-80 max-w-full" />
          </div>
          {state ? <input type="hidden" name="state" value={state} /> : null}
          <Button type="submit" variant="outline">
            Find
          </Button>
        </form>
        <nav aria-label="State" className="flex flex-wrap gap-4 text-sm">
          {filter("All", "")}
          {Object.entries(STATES).map(([value, [, label]]) => filter(label[0]!.toUpperCase() + label.slice(1), value))}
        </nav>
        {mentors.length === 0 ? <p className="text-sm text-muted-foreground">Nobody.</p> : null}
        {mentors.length === SHOWN ? (
          <p className="text-sm text-muted-foreground">Only the newest {SHOWN} are shown. Search for the others.</p>
        ) : null}
        <ul className="space-y-3">
          {mentors.map((m) => {
            const [, label, tone] = Object.values(STATES).find(([status]) => status === m.status)!;
            return (
              <li key={m.id} className="space-y-3 rounded-2xl border border-border p-5 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-bold break-words">{m.user.name}</p>
                  <Pill tone={tone}>{label}</Pill>
                  {m.user.banned ? <Pill tone="destructive">account blocked</Pill> : null}
                </div>
                <p className="break-words text-muted-foreground">
                  {m.user.email}. {m.headline}
                </p>
                {m.status === "REFUSED" ? null : (
                  <p>
                    {m.level[0] + m.level.slice(1).toLowerCase()}. Students now: {m._count.assignments} of {m.maxActiveRuns}.
                  </p>
                )}
                {m.decisionReason ? (
                  <p className="break-words whitespace-pre-line">
                    <span className="font-semibold">What the person reads:</span> {m.decisionReason}
                  </p>
                ) : null}
                <MentorControls
                  mentor={{
                    id: m.id,
                    status: m.status,
                    level: m.level,
                    maxActiveRuns: m.maxActiveRuns,
                    running: m._count.assignments,
                  }}
                />
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
