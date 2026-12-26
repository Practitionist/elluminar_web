import { z } from "zod";

/** A host matches itself and its subdomains, never a longer name that merely contains it. */
const MEETING_HOSTS = [
  "meet.google.com",
  "zoom.us",
  "zoom.com",
  "teams.microsoft.com",
  "teams.live.com",
  "teams.cloud.microsoft",
];

export const MEETING_LINK_MESSAGE =
  "Paste an https:// link from Google Meet, Zoom or Microsoft Teams.";

/** The link in normalised form, or null when it is not one a learner should be sent to. */
export function parseMeetingLink(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  const allowed = MEETING_HOSTS.some(
    (host) => url.hostname === host || url.hostname.endsWith(`.${host}`),
  );
  return allowed ? url.href : null;
}

/** For an action whose only job is to save a meeting link. */
export const meetingLinkSchema = z
  .string()
  .max(2000)
  .transform((value, ctx) => {
    const link = parseMeetingLink(value);
    if (link) return link;
    ctx.addIssue({ code: "custom", message: MEETING_LINK_MESSAGE });
    return z.NEVER;
  });

/** For a form where the meeting link may be left out. An empty form field arrives as "". */
export const optionalMeetingLinkSchema = z
  .string()
  .max(2000)
  .transform((value, ctx) => {
    if (value.trim() === "") return "";
    const link = parseMeetingLink(value);
    if (link) return link;
    ctx.addIssue({ code: "custom", message: MEETING_LINK_MESSAGE });
    return z.NEVER;
  })
  .optional();

/** A hint for whoever pastes a link. */
export const FREE_MEET_HINT =
  "Free Google Meet ends group calls after an hour. For anything longer, use a paid account.";
