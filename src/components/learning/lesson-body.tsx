import { Pill } from "@/components/shared";
import { FormattedText } from "@/components/shared/formatted-text";
import { Button } from "@/components/ui/button";
import { LessonPlayer } from "@/components/video/lesson-player";
import type { LessonFile } from "@/lib/learning/lesson-files";
import { embedUrlSchema } from "@/lib/validation/course";
import type { Playback } from "@/lib/video/playback";

/** The parts of a lesson that a student and a member of staff see alike. Who may open it is the page's business. */

export function LessonArticle({
  body,
  topHeading,
}: {
  body: string | null;
  /** One below the heading with the lesson's title. */
  topHeading?: 2 | 3;
}) {
  return (
    <div className="rounded-2xl border border-border bg-card p-6">
      <FormattedText text={body || "No content yet."} topHeading={topHeading} />
    </div>
  );
}

/** Plays a pasted link or an uploaded video and saves no progress. `playback` comes from `lessonPlayback`, which checks who asks. */
export function LessonVideo({ lessonId, playback }: { lessonId: string; playback: Playback | null }) {
  if (!playback || playback.kind === "none") {
    return (
      <div className="rounded-2xl border border-border bg-card px-6 py-16 text-center text-sm text-muted-foreground">
        This video isn&apos;t available yet. Please come back later.
      </div>
    );
  }
  return <LessonPlayer lessonId={lessonId} playback={playback} />;
}

export function LessonFiles({ files }: { files: LessonFile[] }) {
  return (
    <div className="space-y-2 rounded-2xl border border-border bg-card p-5">
      {files.length === 0 ? (
        <p className="text-sm text-muted-foreground">No files attached.</p>
      ) : (
        files.map((f) => (
          <div
            key={f.id}
            className="flex items-center justify-between rounded-lg border border-border px-3 py-2.5 text-sm"
          >
            <span className="font-semibold">{f.title}</span>
            {f.url ? (
              <Button
                render={<a href={f.url} target="_blank" rel="noreferrer" />}
                variant="outline"
                size="sm"
              >
                Download
              </Button>
            ) : (
              <Pill tone="neutral">storage not configured</Pill>
            )}
          </div>
        ))
      )}
    </div>
  );
}

export function LessonEmbed({ title, body }: { title: string; body: string | null }) {
  // Re-checked on render: a row written before the list of sites may hold anything.
  if (!body || !embedUrlSchema.safeParse(body).success) {
    return (
      <div className="rounded-2xl border border-border bg-card px-6 py-16 text-center text-sm text-muted-foreground">
        Nothing to show for this lesson yet.
      </div>
    );
  }
  return (
    <div className="aspect-video w-full overflow-hidden rounded-2xl border border-border">
      {/* Instructor-supplied third-party page: sandboxed. It learns the name of this site and
          never the course: YouTube shows an error to a page that sends nothing. */}
      <iframe
        src={body}
        title={title}
        className="h-full w-full"
        sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
        referrerPolicy="strict-origin"
        allowFullScreen
      />
    </div>
  );
}
