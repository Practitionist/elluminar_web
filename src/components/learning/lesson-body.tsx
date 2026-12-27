import { Pill } from "@/components/shared";
import { Button } from "@/components/ui/button";
import type { LessonFile } from "@/lib/learning/lesson-files";
import { embedUrlSchema } from "@/lib/validation/course";

/** The parts of a lesson that a student and a member of staff see alike. Who may open it is the page's business. */

export function LessonArticle({ body }: { body: string | null }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-6">
      <div className="prose prose-sm max-w-none whitespace-pre-line dark:prose-invert">
        {body || "No content yet."}
      </div>
    </div>
  );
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
  // Re-checked on render: rows written before the https rule may hold anything.
  if (!body || !embedUrlSchema.safeParse(body).success) {
    return (
      <div className="rounded-2xl border border-border bg-card px-6 py-16 text-center text-sm text-muted-foreground">
        Nothing to show for this lesson yet.
      </div>
    );
  }
  return (
    <div className="aspect-video w-full overflow-hidden rounded-2xl border border-border">
      {/* Instructor-supplied third-party page: sandboxed, and no referrer
          so the course URL never leaks to it. */}
      <iframe
        src={body}
        title={title}
        className="h-full w-full"
        sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
        referrerPolicy="no-referrer"
        allowFullScreen
      />
    </div>
  );
}
