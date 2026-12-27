import { CalendarLinks } from "@/components/learning/calendar-links";
import { Button } from "@/components/ui/button";
import { defenseEvent } from "@/lib/calendar";
import { formatIstDate, formatIstDateTime } from "@/lib/ist";
import { currentCall } from "@/lib/learning/calls";
import { DEFENSES_INCLUDED, type DefensePlan } from "@/lib/learning/defense";
import { defenseJoinPath, defenseJoinUrl, defenseState } from "@/lib/learning/defense-call";
import { KICKOFF_JOIN_OPENS_MINUTES } from "@/lib/learning/kickoff-call";
import { DEFENSE_OUTCOMES, type KickoffOutcome } from "@/lib/validation/mentor";

/**
 * What a live defense is, where this one stands, and how to join it. The Join button is always there, because the join page
 * itself says when it is too early.
 */
export function DefenseCall({
  run,
  defense,
  ready,
  planBy,
  now,
  viewer,
}: {
  run: { id: string; createdAt: Date; project: { product: { title: string } } };
  defense: DefensePlan;
  /** Everything the mentor marks is handed in. */
  ready: boolean;
  /** Until when the mentor is asked to act. */
  planBy: Date | null;
  now: Date;
  viewer: "student" | "mentor";
}) {
  const { planned } = defense;
  const student = viewer === "student";
  const last = currentCall(defense.calls.filter((call) => call !== planned));
  const state = defenseState(planned, now);
  return (
    <>
      {student && !defense.passed ? (
        <p className="text-muted-foreground">
          A call of up to an hour with your mentor, after your mentor has everything they mark and before the final marking. You
          show your work, explain why you built it this way and answer questions. It is not recorded. Your mentor writes down
          how it went, and you read it here. If it doesn&apos;t go well, you can repeat it once.
        </p>
      ) : null}
      {last?.outcome && last.outcome !== "HELD" ? (
        <p>
          On record for {formatIstDateTime(last.scheduledStartAt)}:{" "}
          {DEFENSE_OUTCOMES[last.outcome as KickoffOutcome].toLowerCase()}.
          {student ? " If this isn't right, contact support." : " If this isn't right, contact our team."}
        </p>
      ) : null}
      {planned ? (
        <>
          <p className="font-semibold">{formatIstDateTime(planned.scheduledStartAt)}</p>
          {state !== "over" ? (
            <div className="space-y-2">
              <Button
                render={<a href={defenseJoinPath(run.id)} target="_blank" rel="noreferrer" />}
                nativeButton={false}
                className="rounded-full font-bold"
              >
                Join live defense
              </Button>
              {state === "upcoming" ? (
                <p className="text-muted-foreground text-xs">
                  You can join from {KICKOFF_JOIN_OPENS_MINUTES} minutes before.
                  {student ? " Your work can't be changed until then." : ""}
                </p>
              ) : null}
              <CalendarLinks
                event={defenseEvent(run, planned, defenseJoinUrl(run.id))}
                downloadHref={`/api/calendar/defense/${run.id}`}
                className="text-muted-foreground"
              />
            </div>
          ) : null}
        </>
      ) : (
        <p className="font-semibold">{standing({ defense, ready, planBy, student })}</p>
      )}
      <p className="text-muted-foreground text-xs">
        Defenses used: {defense.used} of {Math.max(defense.allowed, DEFENSES_INCLUDED)}.
        {defense.absences > 0 ? ` Calls the student missed: ${defense.absences}, one is free.` : ""}
      </p>
    </>
  );
}

function standing({
  defense,
  ready,
  planBy,
  student,
}: {
  defense: DefensePlan;
  ready: boolean;
  planBy: Date | null;
  student: boolean;
}): string {
  if (defense.passed) return "Passed. The final marking is next.";
  if (defense.undecided) {
    return student ? "It was held. Your mentor records how it went." : "It was held. Record how it went.";
  }
  if (!defense.left) {
    return student
      ? "You have no live defense left, so your mentor gives the final marking next. If there was a good reason, contact support."
      : "The student has no live defense left. Give the final marking, or ask our team to allow another.";
  }
  if (!ready) {
    return student
      ? "No time is set yet. It comes once you have handed in every step your mentor reviews."
      : "It comes once every step you review is handed in.";
  }
  const until = planBy ? ` by ${formatIstDate(planBy)}` : "";
  return student ? `Your mentor sets a time${until}.` : `Set a time${until}.`;
}
