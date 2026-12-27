import Link from "next/link";

import { Pill } from "@/components/shared";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { COMPLAINT_KINDS, WAITING } from "@/lib/complaints/kinds";
import { db } from "@/lib/db";
import { formatIstDateTime } from "@/lib/ist";

import { ComplaintActions } from "./complaint-actions";
import { OpenRequest } from "./open-request";
import { SpamForm } from "./spam-form";

export const metadata = { title: "Complaints" };

const RECENT = 50;
const SHOWN = 50;

export default async function AdminComplaintsPage() {
  await requirePlatformAdmin();
  // The next legal limit is a different column for each, so the first of both are taken and put in order.
  const [unread, read, total, closed] = await Promise.all([
    db.complaint.findMany({
      where: { status: "OPEN" },
      orderBy: { acknowledgeBy: "asc" },
      take: SHOWN,
    }),
    db.complaint.findMany({
      where: { status: "ACKNOWLEDGED" },
      orderBy: { resolveBy: "asc" },
      take: SHOWN,
    }),
    db.complaint.count({ where: { status: { in: [...WAITING] } } }),
    db.complaint.findMany({
      where: { status: { notIn: [...WAITING] } },
      orderBy: { closedAt: "desc" },
      take: RECENT,
      include: { closedBy: { select: { name: true } } },
    }),
  ]);
  const now = new Date();
  /** The next legal limit: confirming that it was read, then the answer. */
  const next = (c: (typeof unread)[number]) =>
    c.status === "OPEN" ? c.acknowledgeBy : c.resolveBy;
  const waiting = [...unread, ...read]
    .sort((a, b) => next(a).getTime() - next(b).getTime())
    .slice(0, SHOWN);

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
        <h2 className="text-base font-extrabold">Waiting for you ({total})</h2>
        {total > waiting.length ? (
          <p className="text-sm text-muted-foreground">
            These are the {waiting.length} most urgent. The others appear as you close them.
          </p>
        ) : null}
        {waiting.length > 0 ? <SpamForm /> : null}
        {waiting.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing is waiting.</p>
        ) : (
          waiting.map((c) => (
            <article key={c.id} className="space-y-3 rounded-2xl border border-border p-5 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="checkbox"
                  form="not-complaints"
                  name="complaintId"
                  value={c.id}
                  aria-label={`Tick ${c.number}`}
                  className="size-4 accent-primary"
                />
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
                  Nothing has been emailed to them yet.
                </p>
              )}
              {c.kind === "PERSONAL_DATA" ? <OpenRequest complaintId={c.id} /> : null}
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
