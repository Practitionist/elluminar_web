import Link from "next/link";

import { Button } from "@/components/ui/button";
import { formatIstDateTime } from "@/lib/ist";
import { KICKOFF_JOIN_OPENS_MINUTES, type KickoffJoin } from "@/lib/learning/kickoff-call";

type NotNow = Exclude<KickoffJoin, { kind: "go" }>;

function message(result: NotNow, call: string) {
  switch (result.kind) {
    case "early":
      return `The ${call} starts ${formatIstDateTime(result.startsAt)}. You can join from ${KICKOFF_JOIN_OPENS_MINUTES} minutes before.`;
    case "unscheduled":
      return `The ${call} has no time yet.`;
    case "over":
      return `The time to join this ${call} is over.`;
    case "closed":
      return `This project has ended, so there is no ${call} to join.`;
    case "on-hold":
      return result.isStudent
        ? "A refund of this project is open. It is decided before work on the project goes on."
        : "This project is on hold while our team decides a request from the student.";
    case "no-link":
      return result.isStudent
        ? `The ${call} has no meeting link yet. Your mentor or our team has to add one. Try again in a few minutes.`
        : `The ${call} has no meeting link yet, so nobody can join. Add one on the project page.`;
    case "not-found":
      return `There is no ${call} here for this account. You may be signed in with another address, or no longer be on this project.`;
  }
}

/** Why a call with a mentor cannot be joined now, and the way back to its project. */
export function CallNotJoined({ result, name }: { result: NotNow; name: "Kickoff" | "Live defense" }) {
  return (
    <main className="mx-auto max-w-md space-y-4 px-4 py-16 text-center">
      <h1 className="font-display text-2xl font-medium break-words">
        {result.kind === "not-found" ? `${name} not found` : `${name}: ${result.title}`}
      </h1>
      <p className="text-sm text-muted-foreground">{message(result, name.toLowerCase())}</p>
      <Button
        render={<Link href={result.kind === "not-found" ? "/learn/projects" : result.page} />}
        nativeButton={false}
        className="rounded-full"
      >
        {result.kind === "not-found" ? "Your projects" : "Open the project"}
      </Button>
    </main>
  );
}
