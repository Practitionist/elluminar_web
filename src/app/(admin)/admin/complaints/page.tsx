import Link from "next/link";

import { Pill } from "@/components/shared";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { COMPLAINT_KINDS, WAITING } from "@/lib/complaints/kinds";
import { db } from "@/lib/db";
import { formatIstDateTime } from "@/lib/ist";

import { ComplaintActions } from "./complaint-actions";

export const metadata = { title: "Complaints" };

const RECENT = 50;

export default async function AdminComplaintsPage() {
  await requirePlatformAdmin();
  const [waiting, closed] = await Promise.all([
    db.complaint.findMany({ where: { status: { in: [...WAITING] } } }),
    db.complaint.findMany({
      where: { status: { notIn: [...WAITING] } },
      orderBy: { closedAt: "desc" },
      take: RECENT,
      include: { closedBy: { select: { name: true } } },
    }),
  ]);
  const now = new Date();
  /** The next legal limit: confirming that it was read, then the answer. */
  const next = (c: (typeof waiting)[number]) =>
    c.status === "OPEN" ? c.acknowledgeBy : c.resolveBy;
  waiting.sort((a, b) => next(a).getTime() - next(b).getTime());

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">Complaints</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          The most urgent first. What people wrote here is not checked: an order number or a link may
          not be theirs. For something to be taken down, follow the{" "}
          <Link href="/content-removal" className="underline underline-offset-4">
            content removal rule
          </Link>
          .
        </p>
      </div>

      <section className="space-y-4">
        <h2 className="text-base font-extrabold">Waiting for you ({waiting.length})</h2>
        {waiting.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing is waiting.</p>
        ) : (
          waiting.map((c) => (
            <article key={c.id} className="space-y-3 rounded-2xl border border-border p-5 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-extrabold">{c.number}</h3>
                <Pill tone="neutral">{COMPLAINT_KINDS[c.kind]}</Pill>
                {next(c) < now ? <Pill tone="destructive">past its legal limit</Pill> : null}
              </div>
              <p className="text-muted-foreground">
                From {c.name}, {c.email}
                {c.userId ? " (has an account)" : " (address not confirmed)"}. Received{" "}
                {formatIstDateTime(c.createdAt)}.
              </p>
              <p className="font-semibold">
                {c.status === "OPEN"
                  ? `Confirm that you have read it by ${formatIstDateTime(c.acknowledgeBy)}. `
                  : ""}
                Answer by {formatIstDateTime(c.resolveBy)}.
              </p>
              {c.reference ? <p className="break-all">Order number or link: {c.reference}</p> : null}
              <p className="whitespace-pre-line break-words">{c.text}</p>
              {c.copySentAt ? null : (
                <p className="text-muted-foreground">
                  The copy has not been emailed yet. The daily job tries again.
                </p>
              )}
              <ComplaintActions complaintId={c.id} unread={c.status === "OPEN"} />
            </article>
          ))
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-extrabold">Closed, the last {RECENT}</h2>
        {closed.length === 0 ? (
          <p className="text-sm text-muted-foreground">None yet.</p>
        ) : (
          closed.map((c) => (
            <details key={c.id} className="rounded-2xl border border-border p-4 text-sm">
              <summary className="cursor-pointer font-semibold">
                {c.number} · {c.status === "SPAM" ? "not a complaint" : "answered"}{" "}
                {formatIstDateTime(c.closedAt!)} by {c.closedBy?.name}
                {c.closedAt! > c.resolveBy ? " · late" : ""}
                {c.status === "CLOSED" && !c.answerSentAt ? " · answer not emailed yet" : ""}
              </summary>
              <p className="mt-2 text-muted-foreground">
                {COMPLAINT_KINDS[c.kind]}. From {c.name}, {c.email}.
              </p>
              <p className="mt-2 whitespace-pre-line break-words">{c.text}</p>
              {c.answer ? (
                <p className="mt-2 whitespace-pre-line break-words">
                  <strong>Answer:</strong> {c.answer}
                </p>
              ) : null}
            </details>
          ))
        )}
      </section>
    </div>
  );
}
