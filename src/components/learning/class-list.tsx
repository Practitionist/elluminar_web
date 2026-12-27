import { CalendarLinks } from "@/components/learning/calendar-links";
import { RefreshAt } from "@/components/learning/refresh-at";
import { Pill, type PillTone } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { liveClassEvent } from "@/lib/calendar";
import { formatIstDateTime } from "@/lib/ist";
import { classJoinUrl, type StudentClass } from "@/lib/learning/live-access";
import {
  classState,
  JOIN_OPENS_MINUTES,
  joinOpensAt,
  joinPath,
  type ClassState,
} from "@/lib/learning/live-class";

const STATE: Record<ClassState, { label: string; tone: PillTone }> = {
  upcoming: { label: "upcoming", tone: "neutral" },
  open: { label: "open now", tone: "success" },
  ended: { label: "ended", tone: "neutral" },
  cancelled: { label: "cancelled", tone: "destructive" },
};

/** A student's classes, each with its state and, while it can be joined, a Join button. */
export function ClassList({ classes }: { classes: StudentClass[] }) {
  const now = new Date();
  return (
    <ul className="space-y-3">
      <RefreshAt
        times={classes.flatMap((c) =>
          c.status === "CANCELLED"
            ? []
            : [joinOpensAt(c.scheduledStartAt).getTime(), c.scheduledEndAt.getTime()],
        )}
      />
      {classes.map((c) => {
        const state = classState(c, now);
        const live = state === "upcoming" || state === "open";
        return (
          <li key={c.id} className="min-w-0 rounded-2xl border border-border bg-card p-4">
            <Pill tone={STATE[state].tone} className="px-2 py-0.5 text-[10px]">
              {STATE[state].label}
            </Pill>
            <div className="mt-2 text-sm font-extrabold break-words">{c.title}</div>
            {c.course ? <div className="text-xs text-muted-foreground">{c.course.product.title}</div> : null}
            <div className="mt-1 text-xs font-semibold text-muted-foreground">
              {state === "upcoming" ? "Starts at " : ""}
              {formatIstDateTime(c.scheduledStartAt)}
            </div>
            {state === "open" && c.hasLink ? (
              <Button
                render={<a href={joinPath(c.id)} target="_blank" rel="noreferrer" />}
                nativeButton={false}
                className="mt-3 w-full rounded-full font-bold"
              >
                Join class
              </Button>
            ) : null}
            {live ? (
              <p className="mt-2 text-xs text-muted-foreground">
                {c.hasLink
                  ? state === "upcoming"
                    ? `The Join button appears ${JOIN_OPENS_MINUTES} minutes before the start.`
                    : null
                  : "This class has no meeting link yet, so it can't be joined. Ask your instructor to add one."}
              </p>
            ) : null}
            {live && c.isRecorded ? (
              <p className="mt-2 text-xs font-semibold">
                This class is recorded. You choose whether you agree when you join.
              </p>
            ) : null}
            {live && c.purpose === "COHORT_CLASS" ? (
              <CalendarLinks
                event={liveClassEvent(c, classJoinUrl(c.id))}
                downloadHref={`/api/calendar/class/${c.id}`}
                className="mt-2 text-muted-foreground"
              />
            ) : null}
            {state === "ended" && c.recordingHref ? (
              <a href={c.recordingHref} className="mt-2 block text-xs font-bold text-primary underline">
                Watch the recording
              </a>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
