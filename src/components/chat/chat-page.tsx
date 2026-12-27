import { ChevronLeft } from "lucide-react";
import Link from "next/link";

import { Pill } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { type ChatListItem, type ChatPageData, projectChatLink } from "@/lib/chat/access";

import { ChatRoom } from "./chat-room";

/** One chat, the same for students, mentors and teachers. */
export function ChatView({
  chat,
  back,
}: {
  chat: ChatPageData;
  back: { href: string; label: string };
}) {
  const here = chat.people.filter((p) => p.userId !== chat.me.userId && p.side === "TEAM");
  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <div>
        <Link
          href={back.href}
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm font-semibold"
        >
          <ChevronLeft className="size-4" />
          {back.label}
        </Link>
        <h1 className="font-display mt-1 text-xl font-medium tracking-tight sm:text-2xl">{chat.title}</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          {chat.kind === "PROJECT"
            ? "Between the student and the mentor. Messages don't count as a review, and work is handed in on the project page."
            : `Everyone in this cohort can read and write here.${here.length > 0 ? ` Teaching: ${here.map((p) => p.name).join(", ")}.` : ""}`}{" "}
          Our team reads a chat only for a report or a complaint.
        </p>
      </div>
      <ChatRoom {...chat} />
    </div>
  );
}

export function ChatList({ chats, empty }: { chats: ChatListItem[]; empty: string }) {
  if (chats.length === 0) {
    return (
      <div className="border-border bg-card text-muted-foreground rounded-2xl border px-6 py-12 text-center text-sm">
        {empty}
      </div>
    );
  }
  return (
    <ul className="space-y-2">
      {chats.map((c) => (
        <li key={c.id}>
          <Link
            href={c.href}
            className="border-border bg-card hover:bg-muted/50 flex items-center justify-between gap-3 rounded-2xl border px-4 py-3"
          >
            <span className="min-w-0">
              <span className="block truncate font-semibold">{c.title}</span>
              <span className="text-muted-foreground text-xs">
                {c.kind === "PROJECT" ? `With ${c.others.join(", ") || "your next mentor"}` : "Cohort"}
              </span>
            </span>
            <span className="flex shrink-0 gap-2">
              {c.open ? null : <Pill tone="neutral">closed</Pill>}
              {c.unread > 0 ? <Pill tone="primary">{c.unread} new</Pill> : null}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** The way into the project's chat. Nothing while chat is off or this person has no place in it. */
export async function ProjectChatCard({ projectRunId, userId }: { projectRunId: string; userId: string }) {
  const chat = await projectChatLink(projectRunId, userId);
  if (!chat) return null;
  return (
    <div className="border-border bg-card flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-5 text-sm">
      <div>
        <p className="font-extrabold">Messages</p>
        <p className="text-muted-foreground mt-1">
          {chat.open
            ? "Questions between two reviews. Messages don't count as a review."
            : "The chat of this project is closed. You can still read it."}
        </p>
      </div>
      {chat.href ? (
        <Button render={<Link href={chat.href} />} variant="outline">
          Open the chat
        </Button>
      ) : (
        <p className="text-muted-foreground">It opens within a few minutes.</p>
      )}
    </div>
  );
}

/** While a chat page loads. */
export function ChatLoading() {
  return (
    <div role="status" aria-label="Loading" className="mx-auto w-full max-w-3xl space-y-4">
      <div className="bg-muted h-8 w-1/2 animate-pulse rounded-lg" />
      <div className="bg-muted h-96 animate-pulse rounded-2xl" />
    </div>
  );
}
