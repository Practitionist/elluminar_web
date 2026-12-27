import { Pill } from "@/components/shared";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { failedMessages } from "@/lib/commerce/failed-messages";
import { messageKind } from "@/lib/commerce/message-words";
import { formatIstDateTime } from "@/lib/ist";
import { getPaymentProvider } from "@/lib/payments";

import { MessageDecisions } from "./decisions";

export const metadata = { title: "Failed payment messages" };

/** Messages of the payment provider that failed for good. Staff let one try again, or close it with a note. */
export default async function AdminPaymentMessagesPage() {
  await requirePlatformAdmin();
  const { failed, total, closed } = await failedMessages();
  const mode = getPaymentProvider().mode();
  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">Failed payment messages</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          The payment provider told us something, and we could not work with it. Nothing repeats these any more. Find out why, put
          that right, and try again: the same rules decide about the money as for every other message. Close one only when nothing
          is left to do, for example because it was settled by hand.
        </p>
      </div>
      {failed.length === 0 ? <p className="text-sm text-muted-foreground">None. Every message was handled.</p> : null}
      {total > failed.length ? (
        <p className="text-sm text-muted-foreground">
          The oldest {failed.length} of {total}.
        </p>
      ) : null}
      <ul className="space-y-3">
        {failed.map((m) => (
          <li key={m.id} className="space-y-3 rounded-2xl border border-border p-5 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-extrabold">{messageKind(m.eventType)}</h2>
              <span className="font-mono text-xs break-all text-muted-foreground">{m.eventType}</span>
              {m.mode === "TEST" ? <Pill>test money</Pill> : null}
            </div>
            <p className="text-muted-foreground">
              Arrived {formatIstDateTime(m.receivedAt)}. Tried {m.attempts} {m.attempts === 1 ? "time" : "times"}
              {m.lastAttemptedAt ? `, last on ${formatIstDateTime(m.lastAttemptedAt)}` : ""}.
            </p>
            <p className="break-words">
              <span className="font-semibold">Last error:</span> {m.error}
            </p>
            <MessageDecisions key={m.attempts} eventId={m.id} attempts={m.attempts} canRetry={mode !== null && m.mode === mode} />
          </li>
        ))}
      </ul>
      {closed.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-base font-extrabold">Closed last</h2>
          <ul className="space-y-2 text-sm">
            {closed.map((m) => (
              <li key={m.id} className="rounded-2xl border border-border px-4 py-3 break-words">
                <span className="font-bold">{messageKind(m.eventType)}</span>
                {m.processedAt ? `, closed ${formatIstDateTime(m.processedAt)}` : ""}. {m.note}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
