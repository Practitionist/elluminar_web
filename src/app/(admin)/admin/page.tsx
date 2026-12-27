import Link from "next/link";

import { StatCard } from "@/components/dashboard/stat-card";
import { Pill } from "@/components/shared";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { formatIstDate, istDay } from "@/lib/ist";
import { daysText } from "@/lib/learning/due-date-reminders";
import { staffWork } from "@/lib/staff-work";

export const metadata = { title: "Admin" };

/** Everything that waits for a person, the longest wait first, and nothing else to look for. */
export default async function AdminDashboardPage() {
  await requirePlatformAdmin();
  const [work, users] = await Promise.all([staffWork(), db.user.count()]);
  const now = new Date();
  const waiting = work.filter((w) => w.count > 0);
  const nothing = work.filter((w) => w.count === 0);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">Waiting for you</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Everything that needs a person, the longest wait first. A new refund request, a paid project without a mentor and
          whatever has a legal deadline is told at once; the rest comes in one notice a day.
        </p>
      </div>
      {waiting.length === 0 ? (
        <p className="rounded-2xl border border-border bg-card px-5 py-10 text-center text-sm">Nothing is waiting.</p>
      ) : (
        <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
          {waiting.map(({ key, label, href, count, fresh, since, due }) => (
            <li key={key}>
              <Link href={href} className="flex items-center gap-4 px-5 py-4 transition-colors hover:bg-muted/50">
                <span className="w-12 shrink-0 text-2xl font-extrabold tabular-nums">{count}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-bold">{label}</span>
                  <span className="block text-sm text-muted-foreground">
                    {since
                      ? istDay(since) === istDay(now)
                        ? "Since today"
                        : `The longest for ${daysText(istDay(now) - istDay(since))}`
                      : "Whenever you have time"}
                    {fresh > 0 ? `, new since yesterday: ${fresh}` : ""}
                  </span>
                </span>
                {due ? (
                  <Pill tone={due < now ? "destructive" : "distinction"}>
                    {due < now ? "past a deadline" : `by ${formatIstDate(due)}`}
                  </Pill>
                ) : null}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {nothing.length > 0 ? (
        <p className="text-sm text-muted-foreground">
          Nothing waits here: {nothing.map((w) => w.label.toLowerCase()).join("; ")}.
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Total users" value={users} icon="community" tone="success" />
      </div>
    </div>
  );
}
