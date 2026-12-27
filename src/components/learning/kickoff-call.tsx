import { CalendarLinks } from "@/components/learning/calendar-links";
import { Button } from "@/components/ui/button";
import { kickoffEvent } from "@/lib/calendar";
import { formatIstDateTime } from "@/lib/ist";
import {
  KICKOFF_JOIN_OPENS_MINUTES,
  kickoffJoinPath,
  kickoffJoinUrl,
  kickoffState,
} from "@/lib/learning/kickoff-call";
import { KICKOFF_OUTCOMES, type KickoffOutcome } from "@/lib/validation/mentor";

/**
 * What a kickoff is for, when it is, and how to join it. It takes only whether there is a link, never
 * the link. The Join button is always there, because the join page itself says when it is too early.
 */
export function KickoffCall({
  run,
  hasLink,
  now,
  viewer,
}: {
  run: {
    id: string;
    mentorKickoffAt: Date | null;
    kickoffOutcome: KickoffOutcome | null;
    studentMissedKickoffAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    project: { product: { title: string } };
  };
  hasLink: boolean;
  now: Date;
  viewer: "student" | "mentor";
}) {
  const state = kickoffState(run, now);
  if (viewer === "student" && run.kickoffOutcome && run.kickoffOutcome !== "HELD") {
    return (
      <p>
        On record: {KICKOFF_OUTCOMES[run.kickoffOutcome].toLowerCase()}.{" "}
        {run.kickoffOutcome === "MENTOR_ABSENT"
          ? "We're sorry. Your mentor or our team will set a new time, and your due date moves by the time you lose. Work waits until that call has been held."
          : run.studentMissedKickoffAt
            ? "You have already had your one free new call."
            : "You get one free new call. Your mentor or our team will set the time. Your due date stays as it is."}{" "}
        If this isn&apos;t right, contact support.
      </p>
    );
  }
  return (
    <>
      {viewer === "student" && state !== "over" ? (
        <p className="text-muted-foreground">
          The kickoff is a call with your mentor before you start. You agree on the goal, go through the
          steps and dates, and see how your mentor reviews your work. Read the brief before it and bring
          your questions.
        </p>
      ) : null}
      <p className="font-semibold">
        {run.mentorKickoffAt ? formatIstDateTime(run.mentorKickoffAt) : "No time is set yet."}
      </p>
      {run.mentorKickoffAt && state !== "over" ? (
        <div className="space-y-2">
          {hasLink ? (
            <div className="space-y-2">
              <Button
                render={<a href={kickoffJoinPath(run.id)} target="_blank" rel="noreferrer" />}
                nativeButton={false}
                className="rounded-full font-bold"
              >
                Join kickoff
              </Button>
              {state === "upcoming" ? (
                <p className="text-muted-foreground text-xs">
                  You can join from {KICKOFF_JOIN_OPENS_MINUTES} minutes before.
                </p>
              ) : null}
            </div>
          ) : (
            <p className={viewer === "mentor" ? "text-destructive font-medium" : "text-muted-foreground"}>
              {viewer === "mentor"
                ? "There is no meeting link yet, so nobody can join. Add one."
                : "There is no meeting link yet. Your mentor or our team will add one."}
            </p>
          )}
          <CalendarLinks
            event={kickoffEvent({ ...run, mentorKickoffAt: run.mentorKickoffAt }, kickoffJoinUrl(run.id))}
            downloadHref={`/api/calendar/kickoff/${run.id}`}
            className="text-muted-foreground"
          />
        </div>
      ) : null}
    </>
  );
}
