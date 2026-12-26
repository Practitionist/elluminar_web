import Link from "next/link";
import { redirect } from "next/navigation";

import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/auth/session";
import { formatIstDateTime } from "@/lib/ist";
import {
  KICKOFF_JOIN_OPENS_MINUTES,
  kickoffJoinPath,
  resolveKickoffJoin,
  type KickoffJoin,
} from "@/lib/learning/kickoff-call";
import { parseUuidParam } from "@/lib/route-params";

export const metadata = { title: "Join kickoff", robots: { index: false } };

function message(result: Exclude<KickoffJoin, { kind: "go" }>) {
  switch (result.kind) {
    case "early":
      return `The kickoff starts ${formatIstDateTime(result.startsAt)}. You can join from ${KICKOFF_JOIN_OPENS_MINUTES} minutes before.`;
    case "unscheduled":
      return "The kickoff has no time yet.";
    case "over":
      return "The time to join this kickoff is over.";
    case "closed":
      return "This project has ended, so there is no kickoff to join.";
    case "on-hold":
      return result.isStudent
        ? "You've asked for a refund. We'll decide it before work on this project goes on."
        : "This project is on hold while our team decides a request from the student.";
    case "no-link":
      return result.isStudent
        ? "The kickoff has no meeting link yet. Your mentor or our team has to add one. Try again in a few minutes."
        : "The kickoff has no meeting link yet, so nobody can join. Add one on the project page.";
    case "not-found":
      return "There is no kickoff here for this account. You may be signed in with another address, or no longer be on this project.";
  }
}

/** Every Join button and calendar entry of a kickoff points here; access and time are checked on each visit. */
export default async function JoinKickoffPage({ params }: { params: Promise<{ id: string }> }) {
  const id = parseUuidParam((await params).id);
  const { user } = await requireUser(kickoffJoinPath(id));
  const result = await resolveKickoffJoin(id, user.id);
  if (result.kind === "go") redirect(result.url);

  return (
    <main className="mx-auto max-w-md space-y-4 px-4 py-16 text-center">
      <h1 className="font-display text-2xl font-medium break-words">
        {result.kind === "not-found" ? "Kickoff not found" : `Kickoff: ${result.title}`}
      </h1>
      <p className="text-sm text-muted-foreground">{message(result)}</p>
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
