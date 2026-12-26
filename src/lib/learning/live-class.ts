/** When a live class can be joined. No database here, so pages, routes and tests agree. */

/** The Join button works from this long before the start until the class ends. */
export const JOIN_OPENS_MINUTES = 15;

export const joinOpensAt = (startsAt: Date) => new Date(startsAt.getTime() - JOIN_OPENS_MINUTES * 60_000);

/** Our own address for joining. The meeting link itself stays on the server until it is followed. */
export const joinPath = (liveSessionId: string) => `/join/${liveSessionId}`;

export type ClassState = "upcoming" | "open" | "ended" | "cancelled";

export function classState(
  session: { status: string; scheduledStartAt: Date; scheduledEndAt: Date },
  now = new Date(),
): ClassState {
  if (session.status === "CANCELLED") return "cancelled";
  if (session.status === "ENDED" || now >= session.scheduledEndAt) return "ended";
  return now >= joinOpensAt(session.scheduledStartAt) ? "open" : "upcoming";
}
