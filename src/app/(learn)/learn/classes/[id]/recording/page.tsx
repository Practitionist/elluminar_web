import Link from "next/link";
import { notFound } from "next/navigation";

import { requireUser } from "@/lib/auth/session";
import { formatIstDate } from "@/lib/ist";
import { recordingPlayback } from "@/lib/learning/class-recording";
import { parseUuidParam } from "@/lib/route-params";

import { RecordingPlayer } from "./recording-player";

export const metadata = { title: "Recording of a class", robots: { index: false } };

export default async function ClassRecordingPage({ params }: { params: Promise<{ id: string }> }) {
  const id = parseUuidParam((await params).id);
  const { user } = await requireUser(`/learn/classes/${id}/recording`);
  const recording = await recordingPlayback(user, id);
  if (!recording) notFound();
  return (
    <div className="max-w-4xl space-y-4">
      <Link href="/learn/classes" className="text-sm font-semibold text-muted-foreground hover:underline">
        Live classes
      </Link>
      <h1 className="font-display text-2xl font-medium tracking-tight break-words sm:text-3xl">
        {recording.title}
      </h1>
      {recording.playback.kind === "none" ? (
        <p className="text-sm text-muted-foreground">
          The recording can&apos;t be played at the moment. Please come back later.
        </p>
      ) : (
        <RecordingPlayer liveSessionId={id} playback={recording.playback} />
      )}
      <p className="text-sm text-muted-foreground">
        Only your cohort can watch this recording. It is deleted on {formatIstDate(recording.keptUntil)}.
      </p>
    </div>
  );
}
