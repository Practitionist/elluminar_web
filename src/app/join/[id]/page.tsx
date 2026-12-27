import Link from "next/link";
import { redirect } from "next/navigation";

import { Button } from "@/components/ui/button";
import { CLASS_RECORDING_NOTICE } from "@/lib/consent/notices";
import { isPlatformAdmin } from "@/lib/auth/roles";
import { requireUser } from "@/lib/auth/session";
import { formatIstDateTime } from "@/lib/ist";
import { resolveJoin, type JoinResult } from "@/lib/learning/live-access";
import { JOIN_OPENS_MINUTES, joinPath } from "@/lib/learning/live-class";
import { parseUuidParam } from "@/lib/route-params";

import { RecordingAnswer } from "./recording-answer";

export const metadata = { title: "Join class", robots: { index: false } };

function message(result: Exclude<JoinResult, { kind: "go" | "ask-recording" }>) {
  switch (result.kind) {
    case "early":
      return `This class starts ${formatIstDateTime(result.startsAt)}. You can join from ${JOIN_OPENS_MINUTES} minutes before.`;
    case "ended":
      return "This class has ended.";
    case "cancelled":
      return "This class was cancelled.";
    case "no-link":
      return result.studioSlug
        ? "This class has no usable meeting link, so nobody can join. Add one on the Cohorts page."
        : "This class has no meeting link yet. Ask your instructor to add one.";
    case "not-found":
      return "There is no class here for this account. Your access may have ended, or you are signed in with another address.";
  }
}

/** Every join button and calendar entry points here; access and time are checked on each visit. */
export default async function JoinClassPage({ params }: { params: Promise<{ id: string }> }) {
  const id = parseUuidParam((await params).id);
  const { user } = await requireUser(joinPath(id));
  const result = await resolveJoin(id, user.id, { isPlatformAdmin: isPlatformAdmin(user.role) });
  if (result.kind === "go") redirect(result.url);
  if (result.kind === "ask-recording") {
    return (
      <main className="mx-auto max-w-md space-y-4 px-4 py-16">
        <h1 className="font-display text-2xl font-medium break-words">{result.title}</h1>
        <p className="font-semibold">This class is recorded. Do you agree?</p>
        <p className="text-sm text-muted-foreground">{CLASS_RECORDING_NOTICE}</p>
        <RecordingAnswer liveSessionId={id} />
      </main>
    );
  }

  const studioSlug = result.kind === "no-link" ? result.studioSlug : null;
  return (
    <main className="mx-auto max-w-md space-y-4 px-4 py-16 text-center">
      <h1 className="font-display text-2xl font-medium break-words">
        {result.kind === "not-found" ? "Class not found" : result.title}
      </h1>
      <p className="text-sm text-muted-foreground">{message(result)}</p>
      <Button
        render={<Link href={studioSlug ? `/studio/${studioSlug}/cohorts` : "/learn/classes"} />}
        nativeButton={false}
        className="rounded-full"
      >
        {studioSlug ? "Go to Cohorts" : "Your classes"}
      </Button>
    </main>
  );
}
