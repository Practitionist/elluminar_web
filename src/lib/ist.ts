/**
 * Dates and times as people in India read them, whatever time zone the server or the browser runs in.
 * Servers run in UTC, so a time printed without a zone is five and a half hours early.
 */
const TIME_ZONE = "Asia/Kolkata";

/** "12 Jan 2027". */
export const formatIstDate = (at: Date) =>
  at.toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: TIME_ZONE });

/** "12 Jan 2027, 10:00 am IST". */
export const formatIstDateTime = (at: Date) =>
  `${at.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: TIME_ZONE })} IST`;
