/** Shared by the server, which counts, and the bell in the browser. */
export const UNREAD_SHOWN = 9;

/** How many notices are unread, counted no further than `UNREAD_SHOWN` + 1, and when it was read. */
export type Unread = { count: number; at: number };

export const unreadLabel = (count: number) => (count > UNREAD_SHOWN ? `${UNREAD_SHOWN}+` : String(count));

/** Fired in the browser after a notice was read, so that the bell asks at once. */
export const NOTICE_READ_EVENT = "notice-read";
