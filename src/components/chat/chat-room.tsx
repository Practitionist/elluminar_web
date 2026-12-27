"use client";

import { Bell, BellOff, Flag, Megaphone, MoreHorizontal, SendHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { blockInChat, connectChat, muteChat } from "@/actions/chat";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type { ChatPageData } from "@/lib/chat/access";
import { type ChatRoom as Room, openRoom, type RoomMessage, type RoomState } from "@/lib/chat/client";
import { sharesContact } from "@/lib/chat/text";
import { formatIstDateTime } from "@/lib/ist";
import { cn } from "@/lib/utils";

import { MessageText } from "./message-text";
import { ReportDialog } from "./report-dialog";

const MAX_LENGTH = 4000;

/** Thrown with words meant for the person, from the server's own answer. */
class Refused extends Error {}

async function credentials(chatId: string) {
  const answer = await connectChat({ chatId });
  if (!answer?.data) throw new Refused(answer?.serverError ?? "The chat can't be reached right now.");
  return answer.data;
}

export function ChatRoom(props: ChatPageData) {
  const [attempt, setAttempt] = useState(0);
  // A new attempt starts with nothing left over from the last one.
  return <Connected key={`${props.chatId}:${attempt}`} {...props} onRetry={() => setAttempt((n) => n + 1)} />;
}

function Connected({ onRetry, ...chat }: ChatPageData & { onRetry: () => void }) {
  const { chatId } = chat;
  const [state, setState] = useState<RoomState | null>(null);
  const [room, setRoom] = useState<Room | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(() => new Set(chat.blocked));
  const [muted, setMuted] = useState(chat.muted);
  const [reporting, setReporting] = useState<{ ref: string | null } | null>(null);

  useEffect(() => {
    let left = false;
    let opened: Room | null = null;
    openRoom(() => credentials(chatId), (next) => !left && setState(next)).then(
      (r) => {
        if (left) return r.close();
        opened = r;
        setRoom(r);
      },
      (err: unknown) => {
        if (left) return;
        setFailure(err instanceof Refused ? err.message : "The chat can't be reached right now.");
      },
    );
    return () => {
      left = true;
      opened?.close();
    };
  }, [chatId]);

  const count = state?.messages.length ?? 0;
  useEffect(() => {
    if (!room || count === 0) return;
    const read = () => document.visibilityState === "visible" && room.markRead();
    read();
    document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, [room, count]);

  const toggleMute = async () => {
    const answer = await muteChat({ chatId, muted: !muted });
    if (!answer?.data) return void toast.error(answer?.serverError ?? "That didn't work.");
    setMuted(!muted);
    toast.success(muted ? "You get notices about this chat again." : "No more notices or emails about this chat.");
  };

  const toggleBlock = async (userId: string) => {
    const block = !blocked.has(userId);
    const answer = await blockInChat({ chatId, userId, blocked: block });
    if (!answer?.data) return void toast.error(answer?.serverError ?? "That didn't work.");
    setBlocked((now) => {
      const next = new Set(now);
      if (block) next.add(userId);
      else next.delete(userId);
      return next;
    });
    toast.success(block ? "You no longer see their messages. They are not told." : "You see their messages again.");
  };

  if (state?.removed) return <Notice title="You are no longer in this chat" />;
  if (failure) {
    return (
      <Notice title={failure}>
        <Button variant="outline" onClick={onRetry}>
          Try again
        </Button>
      </Notice>
    );
  }

  const canWrite = chat.open && !state?.closed;
  return (
    <section
      aria-label={`Chat: ${chat.title}`}
      className="border-border bg-card flex h-[calc(100dvh-15rem)] min-h-96 flex-col rounded-2xl border"
    >
      <div className="border-border flex items-center justify-end gap-1 border-b px-3 py-2">
        <Button variant="ghost" size="sm" onClick={() => void toggleMute()} aria-pressed={muted}>
          {muted ? <BellOff aria-hidden /> : <Bell aria-hidden />}
          {muted ? "Muted" : "Mute"}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setReporting({ ref: null })}>
          <Flag aria-hidden />
          Report
        </Button>
      </div>
      {state && !state.online ? (
        <p role="status" className="bg-muted px-4 py-1.5 text-center text-xs">
          Connection lost. Trying again…
        </p>
      ) : null}
      {state && room ? (
        <MessageList
          chat={chat}
          state={state}
          room={room}
          blocked={blocked}
          onReport={(ref) => setReporting({ ref })}
          onBlock={(userId) => void toggleBlock(userId)}
        />
      ) : (
        <div className="flex-1 space-y-4 p-4" role="status" aria-label="Loading messages">
          {["w-2/3", "ml-auto w-1/2", "w-3/5"].map((width) => (
            <Skeleton key={width} className={cn("h-12 rounded-2xl", width)} />
          ))}
        </div>
      )}
      {canWrite ? (
        <Composer room={room} canAnnounce={chat.kind === "COHORT" && chat.me.side === "TEAM"} />
      ) : (
        <p className="border-border text-muted-foreground border-t px-4 py-3 text-center text-sm">
          This chat is closed. You can still read it.
        </p>
      )}
      {reporting ? (
        <ReportDialog chatId={chatId} messageRef={reporting.ref} onClose={() => setReporting(null)} />
      ) : null}
    </section>
  );
}

function Notice({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div role="alert" className="border-border bg-card space-y-4 rounded-2xl border px-6 py-12 text-center">
      <p className="text-sm">{title}</p>
      {children}
    </div>
  );
}

function MessageList({
  chat,
  state,
  room,
  blocked,
  onReport,
  onBlock,
}: {
  chat: ChatPageData;
  state: RoomState;
  room: Room;
  blocked: Set<string>;
  onReport: (ref: string) => void;
  onBlock: (userId: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const [loading, setLoading] = useState(false);
  const newest = state.messages.at(-1)?.ref;
  useEffect(() => {
    if (atEnd.current) box.current?.scrollTo({ top: box.current.scrollHeight });
  }, [newest]);

  const people = new Map(chat.people.map((p) => [p.userId, p]));
  const teamWord = chat.kind === "PROJECT" ? "mentor" : "instructor";
  const loadOlder = async () => {
    setLoading(true);
    const before = box.current?.scrollHeight ?? 0;
    await room.loadOlder().catch(() => toast.error("Older messages could not be loaded."));
    setLoading(false);
    // Keeps the message the person was reading where it was.
    requestAnimationFrame(() => {
      if (box.current) box.current.scrollTop += box.current.scrollHeight - before;
    });
  };
  const remove = async (ref: string) => {
    if (!(await room.remove(ref))) toast.error("The message could not be deleted.");
  };

  return (
    <div
      ref={box}
      role="log"
      aria-label="Messages"
      tabIndex={0}
      onScroll={({ currentTarget: el }) => {
        atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }}
      className="flex-1 space-y-3 overflow-y-auto overscroll-contain p-4"
    >
      {state.hasOlder ? (
        <div className="text-center">
          <Button variant="ghost" size="sm" disabled={loading} onClick={() => void loadOlder()}>
            {loading ? "Loading…" : "Show older messages"}
          </Button>
        </div>
      ) : null}
      {state.messages.length === 0 ? (
        <p className="text-muted-foreground py-12 text-center text-sm">
          No messages yet. Ask your first question here.
        </p>
      ) : null}
      {state.messages.map((m: RoomMessage) => {
        const author = people.get(m.authorId);
        const mine = m.authorId === chat.me.userId;
        const byTeam = author?.side === "TEAM";
        // Anyone could set the mark on their own message; it only counts from the teaching team.
        const announcement = m.announcement && byTeam && chat.kind === "COHORT";
        const isBlocked = blocked.has(m.authorId);
        const canDelete = mine || (chat.kind === "COHORT" && chat.me.side === "TEAM");
        return (
          <article key={m.ref} className={cn("flex gap-1", mine && "flex-row-reverse")}>
            <div
              className={cn(
                "min-w-0 max-w-[85%] rounded-2xl border px-3 py-2",
                mine ? "bg-primary/10 border-transparent" : "border-border",
                announcement && "border-primary border-2",
              )}
            >
              <p className="text-muted-foreground mb-1 text-xs">
                {announcement ? (
                  <span className="text-foreground mr-1 inline-flex items-center gap-1 font-bold">
                    <Megaphone className="size-3" aria-hidden /> Announcement ·
                  </span>
                ) : null}
                <span className="text-foreground font-semibold">
                  {mine ? "You" : (author?.name ?? "Someone who left")}
                </span>
                {byTeam && !mine ? ` (${teamWord})` : ""} · {formatIstDateTime(new Date(m.sentAt))}
              </p>
              {m.deleted ? (
                <p className="text-muted-foreground text-sm italic">This message was deleted.</p>
              ) : isBlocked ? (
                <p className="text-muted-foreground text-sm italic">Message from someone you blocked.</p>
              ) : (
                <MessageText body={m.body} />
              )}
            </div>
            {m.deleted ? null : (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={<Button variant="ghost" size="icon-sm" aria-label="Message options" />}
                  nativeButton
                >
                  <MoreHorizontal aria-hidden />
                </DropdownMenuTrigger>
                <DropdownMenuContent align={mine ? "end" : "start"}>
                  {canDelete ? (
                    <DropdownMenuItem onClick={() => void remove(m.ref)}>Delete</DropdownMenuItem>
                  ) : null}
                  {mine ? null : (
                    <>
                      <DropdownMenuItem onClick={() => onReport(m.ref)}>Report</DropdownMenuItem>
                      <DropdownMenuItem onClick={() => onBlock(m.authorId)}>
                        {isBlocked ? "Unblock this person" : "Block this person"}
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </article>
        );
      })}
    </div>
  );
}

function Composer({ room, canAnnounce }: { room: Room | null; canAnnounce: boolean }) {
  const [draft, setDraft] = useState("");
  const [announcement, setAnnouncement] = useState(false);
  const [sending, setSending] = useState(false);
  // Stays the same while the same words are tried again, so that they never arrive twice.
  const ref = useRef<string | null>(null);

  const send = async () => {
    const body = draft.trim();
    if (!room || !body || sending) return;
    setSending(true);
    ref.current ??= crypto.randomUUID();
    const result = await room.send({ ref: ref.current, body, announcement });
    setSending(false);
    if (result === "sent") {
      ref.current = null;
      setDraft("");
      setAnnouncement(false);
      return;
    }
    if (result === "filtered") {
      ref.current = null;
      toast.error("This message was not sent, because it has a word that isn't allowed here.");
    } else {
      toast.error("The message was not sent. Check your connection and try again.");
    }
  };

  return (
    <form
      className="border-border space-y-2 border-t p-3"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      {sharesContact(draft) ? (
        <p role="status" className="text-xs">
          This looks like a phone number or another contact. Keep your talk here: outside of it our team
          can&apos;t help you if something goes wrong. Never pay anyone outside the platform.
        </p>
      ) : null}
      <div className="flex items-end gap-2">
        <Textarea
          aria-label="Your message"
          placeholder="Write a message. Put code between ``` lines."
          rows={2}
          maxLength={MAX_LENGTH}
          value={draft}
          disabled={!room}
          className="max-h-40 min-h-11 flex-1 text-base sm:text-sm"
          onChange={(e) => {
            ref.current = null;
            setDraft(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <Button type="submit" size="icon-lg" aria-label="Send" disabled={!room || sending || !draft.trim()}>
          <SendHorizontal aria-hidden />
        </Button>
      </div>
      {canAnnounce ? (
        <label className="flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            className="accent-primary size-4"
            checked={announcement}
            onChange={(e) => setAnnouncement(e.target.checked)}
          />
          Announcement: every student gets a notice, and an email if they don&apos;t read it
        </label>
      ) : null}
    </form>
  );
}
