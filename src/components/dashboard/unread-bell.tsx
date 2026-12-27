"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

import { NOTICE_READ_EVENT, type Unread, unreadLabel } from "@/lib/notices/unread";

const ASK_EVERY_MS = 60_000;

/**
 * The bell with the number of unread notices. The server sends the first number with the page. After that it asks once a
 * minute while the page can be seen, and when it comes back into view, so reading in another tab shows here too.
 */
export function UnreadBell({ initial }: { initial: Unread }) {
  const [asked, setAsked] = useState(initial);
  const { count } = initial.at > asked.at ? initial : asked;

  useEffect(() => {
    const ask = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const response = await fetch("/api/notifications/unread", { cache: "no-store" });
        if (!response.ok) return;
        const answer = (await response.json()) as Unread;
        setAsked((last) => (answer.at > last.at ? answer : last));
      } catch {
        // Offline. The next minute asks again.
      }
    };
    const timer = setInterval(ask, ASK_EVERY_MS);
    document.addEventListener("visibilitychange", ask);
    window.addEventListener(NOTICE_READ_EVENT, ask);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", ask);
      window.removeEventListener(NOTICE_READ_EVENT, ask);
    };
  }, []);

  return (
    <Link
      href="/learn/notifications"
      className="relative inline-flex size-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
      aria-label={count > 0 ? `Notifications, ${unreadLabel(count)} unread` : "Notifications"}
    >
      <Bell className="size-4" />
      {count > 0 ? (
        <span
          aria-hidden
          className="absolute top-0.5 right-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground"
        >
          {unreadLabel(count)}
        </span>
      ) : null}
    </Link>
  );
}
