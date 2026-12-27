/**
 * Dates and times as people in India read them, whatever time zone the server or the browser runs in.
 * Servers run in UTC, so a time printed without a zone is five and a half hours early and a date can
 * be a day behind. `tests/unit/date-zone-guard.test.ts` refuses such calls.
 */
const TIME_ZONE = "Asia/Kolkata";
/** India has no daylight saving, so the offset is fixed. */
const OFFSET = "+05:30";

/** "12 Jan 2027", or the parts asked for, such as `{ weekday: "short" }`. */
export const formatIstDate = (
  at: Date,
  options: Intl.DateTimeFormatOptions = { dateStyle: "medium" },
) => at.toLocaleDateString("en-IN", { ...options, timeZone: TIME_ZONE });

/** "12 Jan 2027, 10:00 am IST". */
export const formatIstDateTime = (at: Date) =>
  `${at.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: TIME_ZONE })} IST`;

const DAY_MS = 86_400_000;
const OFFSET_MS = 5.5 * 3_600_000;

/** The number of the Indian calendar day `at` falls on. Two of them subtract to whole days. */
export const istDay = (at: Date) => Math.floor((at.getTime() + OFFSET_MS) / DAY_MS);
/** Such a day number as a key or an audit row writes it: "2027-01-10". */
export const isoDay = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
/** The moment that Indian day begins, or `hour` o'clock on it. */
export const istDayStart = (day: number, hour = 0) =>
  new Date(day * DAY_MS - OFFSET_MS + hour * 3_600_000);

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;
const atIst = (value: string, shape: RegExp, time = "") =>
  new Date(shape.test(value) ? `${value}${time}${OFFSET}` : Number.NaN);

/**
 * Form inputs carry no zone, and `new Date(value)` would read them in the browser's (or, for a date,
 * in UTC). These read them as Indian time. Anything else gives an invalid date, which zod refuses.
 */
/** The other way round: what a `datetime-local` field shows for this moment. */
export const istInputValue = (at: Date) => new Date(at.getTime() + OFFSET_MS).toISOString().slice(0, 16);

export const parseIstDateTime = (value: string) => atIst(value, DATE_TIME);
/** The first moment of a `type="date"` value, for a "starts" field. */
export const parseIstDayStart = (value: string) => atIst(value, DATE, "T00:00:00.000");
/** The last moment of a `type="date"` value, so an "ends" or "expires" day is included. */
export const parseIstDayEnd = (value: string) => atIst(value, DATE, "T23:59:59.999");
