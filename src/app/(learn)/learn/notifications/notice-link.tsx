"use client";

import Link from "next/link";

import { markNotificationRead } from "@/actions/notifications";
import { NOTICE_READ_EVENT } from "@/lib/notices/unread";

/** Opening a notice marks it as read. */
export function NoticeLink({
  id,
  unread,
  ...link
}: { id: string; unread: boolean } & React.ComponentProps<typeof Link>) {
  return (
    <Link
      {...link}
      onClick={() => {
        if (!unread) return;
        // Not awaited: the page opens at once, and a notice that stays unread does no harm.
        void markNotificationRead({ id })
          .then(() => window.dispatchEvent(new Event(NOTICE_READ_EVENT)))
          .catch(() => {});
      }}
    />
  );
}
