import { requirePlatformAdmin } from "@/lib/auth/session";
import { chatConfigured, chatProvider } from "@/lib/chat/current";
import { WAITING } from "@/lib/complaints/kinds";
import { db } from "@/lib/db";
import { formatIstDateTime } from "@/lib/ist";

import { CloseReport, SetUpChat, StaffTranscript } from "./chat-tools";

export const metadata = { title: "Chats" };

const REASONS = {
  HARASSMENT: "Insulting, threatening or unwanted",
  OFF_PLATFORM: "Contact or payment outside the platform",
  SPAM: "Advertising or spam",
  OTHER: "Something else",
} as const;

const subject = {
  projectRun: { select: { project: { select: { product: { select: { title: true } } } } } },
  cohort: { select: { name: true, course: { select: { product: { select: { title: true } } } } } },
} as const;
const titleOf = (chat: {
  projectRun: { project: { product: { title: string } } } | null;
  cohort: { name: string; course: { product: { title: string } } } | null;
}) => chat.projectRun?.project.product.title ?? `${chat.cohort?.course.product.title} · ${chat.cohort?.name}`;

export default async function AdminChatsPage() {
  await requirePlatformAdmin();
  const on = (await chatProvider()) !== null;
  const [reports, complaints] = await Promise.all([
    db.chatReport.findMany({
      where: { closedAt: null },
      orderBy: { createdAt: "asc" },
      take: 50,
      include: { reporter: { select: { name: true } }, chat: { select: { id: true, ...subject } } },
    }),
    db.complaint.findMany({
      where: { status: { in: [...WAITING] }, user: { chatMemberships: { some: {} } } },
      orderBy: { resolveBy: "asc" },
      take: 50,
      select: {
        id: true,
        number: true,
        name: true,
        user: { select: { chatMemberships: { select: { chat: { select: { id: true, ...subject } } } } } },
      },
    }),
  ]);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">Chats</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          You can read a chat only while a report or a complaint about it is open. Each time is recorded
          with your name.
        </p>
      </div>

      <section className="border-border space-y-3 rounded-2xl border p-5 text-sm">
        <h2 className="text-base font-extrabold">The chat service</h2>
        <p>
          {!chatConfigured()
            ? "Chat is off: its two keys are not in the hosting settings yet. Nobody sees anything of it."
            : on
              ? "Chat is on. Set it up again after a release that changed what is allowed in a chat. To turn it off, use the feature flag “chat”."
              : "The keys are there. Set chat up to turn it on for everyone."}
        </p>
        {chatConfigured() ? <SetUpChat on={on} /> : null}
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-extrabold">Reports ({reports.length})</h2>
        {reports.length === 0 ? <p className="text-muted-foreground text-sm">Nothing is waiting.</p> : null}
        {reports.map((r) => (
          <article key={r.id} className="border-border space-y-3 rounded-2xl border p-5 text-sm">
            <h3 className="font-semibold">
              {REASONS[r.reason]} · {titleOf(r.chat)}
            </h3>
            <p className="text-muted-foreground">
              From {r.reporter.name}, {formatIstDateTime(r.createdAt)}.
              {r.messageRef ? "" : " About the whole chat."}
            </p>
            {r.details ? <p className="break-words whitespace-pre-line">{r.details}</p> : null}
            <StaffTranscript chatId={r.chat.id} reason={{ reportId: r.id }} messageRef={r.messageRef} />
            <CloseReport reportId={r.id} />
          </article>
        ))}
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-extrabold">Open complaints from people who have a chat</h2>
        {complaints.length === 0 ? <p className="text-muted-foreground text-sm">None.</p> : null}
        {complaints.map((c) => (
          <article key={c.id} className="border-border space-y-3 rounded-2xl border p-5 text-sm">
            <h3 className="font-semibold">
              {c.number} · {c.name}
            </h3>
            {c.user?.chatMemberships.map(({ chat }) => (
              <div key={chat.id} className="space-y-2">
                <p>{titleOf(chat)}</p>
                <StaffTranscript chatId={chat.id} reason={{ complaintId: c.id }} messageRef={null} />
              </div>
            ))}
          </article>
        ))}
      </section>
    </div>
  );
}
