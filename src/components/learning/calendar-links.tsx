import { googleCalendarUrl, type CalendarEvent } from "@/lib/calendar";
import { cn } from "@/lib/utils";

/** Show only to someone who may see the meeting link: the Google link carries it. */
export function CalendarLinks({
  event,
  downloadHref,
  className,
}: {
  event: CalendarEvent;
  /** The .ics route for the same event. */
  downloadHref: string;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex flex-wrap gap-3 text-xs font-semibold", className)}>
      <a href={googleCalendarUrl(event)} target="_blank" rel="noreferrer" className="underline">
        Add to Google Calendar
      </a>
      <a href={downloadHref} className="underline">
        Calendar file
      </a>
    </span>
  );
}
