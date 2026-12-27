import { Pill } from "@/components/shared";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { formatIstDate, formatIstDateTime } from "@/lib/ist";
import { OPEN_REQUESTS } from "@/lib/privacy/requests";
import { BLOCKER_TEXT, REQUEST_KINDS, REQUEST_STATUS } from "@/lib/privacy/words";

import { FinishForm } from "./finish-form";

export const metadata = { title: "Personal data" };

const RECENT = 50;
const SHOWN = 100;

export default async function AdminPrivacyPage() {
  await requirePlatformAdmin();
  const [open, closed] = await Promise.all([
    db.privacyRequest.findMany({
      where: { status: { in: [...OPEN_REQUESTS] } },
      orderBy: [{ dueAt: "asc" }, { id: "asc" }],
      take: SHOWN,
      include: { user: { select: { name: true, email: true } }, complaint: { select: { number: true } } },
    }),
    db.privacyRequest.findMany({
      where: { status: { notIn: [...OPEN_REQUESTS] } },
      orderBy: { completedAt: "desc" },
      take: RECENT,
      include: { user: { select: { id: true, name: true } }, handledBy: { select: { name: true } } },
    }),
  ]);
  const now = new Date();

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">Personal data</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          People who asked for a copy, a correction or the erasure of their account. The nearest deadline first. An erasure
          is done by the daily job: you only clear what holds it up, or refuse it.
        </p>
      </div>

      <section className="space-y-4">
        <h2 className="text-base font-extrabold">Open ({open.length})</h2>
        {open.length === 0 ? <p className="text-sm text-muted-foreground">Nothing is open.</p> : null}
        {open.map((r) => (
          <article key={r.id} className="space-y-3 rounded-2xl border border-border p-5 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-extrabold">{REQUEST_KINDS[r.kind]}</h3>
              <Pill tone={r.status === "BLOCKED" ? "destructive" : "neutral"}>
                {r.erasedAt ? "erased here, a supplier is not finished" : REQUEST_STATUS[r.status]}
              </Pill>
              {r.dueAt < now ? <Pill tone="destructive">past its deadline</Pill> : null}
            </div>
            <p className="text-muted-foreground">
              {r.user.name}, {r.user.email}. Asked on {formatIstDateTime(r.createdAt)}
              {r.complaint ? `, with complaint ${r.complaint.number}` : ""}.
            </p>
            <p className="font-semibold">
              To be done by {formatIstDate(r.dueAt)}.
              {r.status === "WAITING_PERIOD" ? ` It starts after ${formatIstDateTime(r.startsAt!)}.` : ""}
            </p>
            {r.blockedBy.length > 0 ? (
              <div>
                <p>The person was told:</p>
                <ul className="mt-1 list-disc space-y-1 pl-5">
                  {r.blockedBy.map((b) => (
                    <li key={b}>{BLOCKER_TEXT[b]}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {r.erasedAt ? (
              <p>
                Our own data went on {formatIstDateTime(r.erasedAt)}. The daily job asks the chat service, the payment
                provider and the file storage again until all of them are done.
              </p>
            ) : (
              <FinishForm requestId={r.id} canBeDone={r.kind !== "ERASE"} />
            )}
          </article>
        ))}
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-extrabold">Finished, the last {RECENT}</h2>
        {closed.length === 0 ? <p className="text-sm text-muted-foreground">None yet.</p> : null}
        {closed.map((r) => (
          <details key={r.id} className="rounded-2xl border border-border p-4 text-sm">
            <summary className="cursor-pointer font-semibold">
              {REQUEST_KINDS[r.kind]} · {REQUEST_STATUS[r.status]} {formatIstDateTime(r.completedAt!)}
              {r.completedAt! > r.dueAt ? " · late" : ""}
            </summary>
            <p className="mt-2 text-muted-foreground">
              {r.user.name}, account {r.user.id}
              {r.handledBy ? `. Handled by ${r.handledBy.name}` : ""}.
            </p>
            {r.outcomeNote ? <p className="mt-2 break-words">{r.outcomeNote}</p> : null}
          </details>
        ))}
      </section>
    </div>
  );
}
