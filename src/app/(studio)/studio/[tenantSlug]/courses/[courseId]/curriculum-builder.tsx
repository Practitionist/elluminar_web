"use client";

import { ChevronDown, ChevronUp, Pencil, Plus, X } from "lucide-react";
import Link from "next/link";
import { useAction } from "next-safe-action/hooks";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import {
  deleteEntity,
  reorderEntity,
  upsertLesson,
  upsertSection,
} from "@/actions/course";
import {
  attachLessonResources,
  finalizeResourceUpload,
  removeLessonResource,
  requestResourceUpload,
} from "@/actions/resources";
import { cancelLessonVideoUpload, checkLessonVideo, startLessonVideo } from "@/actions/video";
import { showActionError } from "@/app/(learn)/account/action-error";
import { Pill, type PillTone } from "@/components/shared";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { LessonVideo } from "@/components/video/lesson-video";
import {
  useVideoUploads,
  type SavedUpload,
  type UploadState,
  type VideoUploads,
} from "@/components/video/use-video-uploads";
import { EMBED_HELP } from "@/lib/learning/embed-hosts";

type LessonRow = {
  id: string;
  title: string;
  type: string;
  isFreePreview: boolean;
  releaseAfterDays: number | null;
  durationSec: number | null;
  /** Where its video is: uploaded here, or a pasted link. */
  video: "uploaded" | "link" | null;
  /** An upload that is not ready yet. */
  upload: SavedUpload | null;
  labRef: string | null;
  body: string | null;
  resources: Array<{ id: string; title: string }>;
};

type SectionRow = { id: string; title: string; lessons: LessonRow[] };

const RESOURCE_ACCEPT = ".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.md,.csv,.png,.jpg,.jpeg,.webp,.gif,.zip";

const MIME_BY_EXT: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  zip: "application/zip",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

function mimeForResource(file: File): string {
  if (file.type) return file.type;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return MIME_BY_EXT[ext] ?? "";
}

const LESSON_TYPES = [
  { value: "VIDEO", label: "Video" },
  { value: "ARTICLE", label: "Article" },
  { value: "QUIZ", label: "Quiz" },
  { value: "ASSIGNMENT", label: "Assignment" },
  { value: "CODE_LAB", label: "Code lab (planned, students can't open it yet)" },
  { value: "RESOURCE", label: "Resource" },
  { value: "EMBED", label: "Embed" },
];

const UPLOAD_PILL: Record<UploadState["phase"], { label: string; tone: PillTone }> = {
  starting: { label: "uploading", tone: "distinction" },
  sending: { label: "uploading", tone: "distinction" },
  paused: { label: "upload paused", tone: "distinction" },
  unfinished: { label: "upload not finished", tone: "destructive" },
  preparing: { label: "video being prepared", tone: "distinction" },
  failed: { label: "upload failed", tone: "destructive" },
};

function VideoPill({ lesson, uploads }: { lesson: LessonRow; uploads: VideoUploads }) {
  const state = uploads.stateOf(lesson.id);
  const pill = state
    ? UPLOAD_PILL[state.phase]
    : lesson.video
      ? ({ label: "video ready", tone: "success" } as const)
      : ({ label: "no video", tone: "neutral" } as const);
  return (
    <Pill tone={pill.tone} className="shrink-0">
      {pill.label}
      {state?.phase === "sending" ? ` ${state.percent}%` : ""}
    </Pill>
  );
}

export function CurriculumBuilder({
  tenantSlug,
  courseId,
  sections,
  canUploadVideo,
}: {
  tenantSlug: string;
  courseId: string;
  sections: SectionRow[];
  canUploadVideo: boolean;
}) {
  const videoActions = useMemo(
    () => ({
      start: (lessonId: string, file: { sizeBytes: number; durationSec: number | null }) =>
        startLessonVideo({ tenantSlug, lessonId, file }),
      check: (lessonId: string) => checkLessonVideo({ tenantSlug, lessonId }),
      cancel: (lessonId: string) => cancelLessonVideoUpload({ tenantSlug, lessonId }),
    }),
    [tenantSlug],
  );
  const uploads = useVideoUploads(
    videoActions,
    Object.fromEntries(sections.flatMap((s) => s.lessons.map((l) => [l.id, l.upload]))),
  );
  const sectionAction = useAction(upsertSection, {
    onSuccess: () => toast.success("Section saved"),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  const reorder = useAction(reorderEntity, {
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  const remove = useAction(deleteEntity, {
    onSuccess: () => toast.success("Deleted"),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });

  function addSection() {
    const title = window.prompt("Section title");
    if (title) sectionAction.execute({ tenantSlug, courseId, title });
  }

  return (
    <div className="space-y-4">
      {sections.map((section) => (
        <div
          key={section.id}
          className="rounded-2xl border border-border bg-card p-5"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="text-base font-extrabold">{section.title}</div>
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon-sm"
                title="Move up"
                onClick={() =>
                  reorder.execute({ tenantSlug, courseId, kind: "SECTION", id: section.id, direction: "UP" })
                }
              >
                <ChevronUp />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                title="Move down"
                onClick={() =>
                  reorder.execute({ tenantSlug, courseId, kind: "SECTION", id: section.id, direction: "DOWN" })
                }
              >
                <ChevronDown />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                title="Rename"
                onClick={() => {
                  const title = window.prompt("Section title", section.title);
                  if (title)
                    sectionAction.execute({ tenantSlug, courseId, sectionId: section.id, title });
                }}
              >
                <Pencil />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                title="Delete section"
                onClick={() => {
                  if (window.confirm("Delete this section and all its lessons?"))
                    remove.execute({ tenantSlug, courseId, kind: "SECTION", id: section.id });
                }}
              >
                <X />
              </Button>
            </div>
          </div>
          <div className="mt-4 space-y-2">
            {section.lessons.map((lesson) => (
              <div
                key={lesson.id}
                className="flex items-center justify-between rounded-xl border border-border px-3 py-2.5"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Pill tone="neutral" className="shrink-0">
                    {lesson.type.toLowerCase().replace("_", " ")}
                  </Pill>
                  <span className="truncate text-sm font-semibold">{lesson.title}</span>
                  {lesson.isFreePreview && (
                    <Pill tone="primary" className="shrink-0">
                      preview
                    </Pill>
                  )}
                  {lesson.type === "VIDEO" && <VideoPill lesson={lesson} uploads={uploads} />}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {lesson.type === "QUIZ" && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="rounded-full"
                      render={
                        <Link
                          href={`/studio/${tenantSlug}/courses/${courseId}/quiz/${lesson.id}`}
                        />
                      }
                    >
                      Questions
                    </Button>
                  )}
                  {lesson.type === "ASSIGNMENT" && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="rounded-full"
                      render={
                        <Link
                          href={`/studio/${tenantSlug}/courses/${courseId}/assignment/${lesson.id}`}
                        />
                      }
                    >
                      Configure
                    </Button>
                  )}
                  <LessonDialog
                    tenantSlug={tenantSlug}
                    courseId={courseId}
                    sectionId={section.id}
                    lesson={lesson}
                    uploads={canUploadVideo ? uploads : null}
                  />
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() =>
                      reorder.execute({ tenantSlug, courseId, kind: "LESSON", id: lesson.id, direction: "UP" })
                    }
                  >
                    <ChevronUp />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() =>
                      reorder.execute({ tenantSlug, courseId, kind: "LESSON", id: lesson.id, direction: "DOWN" })
                    }
                  >
                    <ChevronDown />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => {
                      if (window.confirm("Delete this lesson?"))
                        remove.execute({ tenantSlug, courseId, kind: "LESSON", id: lesson.id });
                    }}
                  >
                    <X />
                  </Button>
                </div>
              </div>
            ))}
            <LessonDialog
              tenantSlug={tenantSlug}
              courseId={courseId}
              sectionId={section.id}
              uploads={canUploadVideo ? uploads : null}
            />
          </div>
        </div>
      ))}
      <Button variant="outline" onClick={addSection} className="rounded-full">
        <Plus className="size-3.5" />
        Add section
      </Button>
    </div>
  );
}

function LessonDialog({
  tenantSlug,
  courseId,
  sectionId,
  lesson,
  uploads,
}: {
  tenantSlug: string;
  courseId: string;
  sectionId: string;
  lesson?: LessonRow;
  /** Null while no video host is set up: then only a link can be pasted. */
  uploads: VideoUploads | null;
}) {
  const [open, setOpen] = useState(false);
  /** A new video lesson is saved first; the dialog then stays open for its file. */
  const [savedId, setSavedId] = useState<string | null>(null);
  const lessonId = lesson?.id ?? savedId ?? undefined;
  const [type, setType] = useState(lesson?.type ?? "VIDEO");
  const [isFreePreview, setIsFreePreview] = useState(lesson?.isFreePreview ?? false);
  const [pendingFiles, setPendingFiles] = useState<Array<{ file: File; title: string }>>([]);

  const detach = useAction(removeLessonResource, {
    onSuccess: () => toast.success("Attachment removed"),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });

  const { execute, isPending } = useAction(upsertLesson, {
    onSuccess: async ({ data, input }) => {
      // RESOURCE lessons: push chosen files through presigned uploads, then attach.
      if (type === "RESOURCE" && pendingFiles.length > 0 && data?.lessonId) {
        const attached: Array<{ assetId: string; title: string }> = [];
        for (const pf of pendingFiles) {
          try {
            const mime = mimeForResource(pf.file);
            if (!mime || pf.file.size > 25 * 1024 * 1024) {
              throw new Error(
                `${pf.file.name}: unsupported type or larger than 25 MB.`,
              );
            }
            const presign = await requestResourceUpload({
              tenantSlug,
              courseId,
              filename: pf.file.name,
              mime,
              sizeBytes: pf.file.size,
            });
            if (presign?.serverError || !presign?.data) {
              throw new Error(presign?.serverError ?? `Couldn't upload ${pf.file.name}.`);
            }
            const put = await fetch(presign.data.uploadUrl, {
              method: "PUT",
              // The stored type must equal the one just announced, also when the browser has none.
              headers: { "Content-Type": mime },
              body: pf.file,
            });
            if (!put.ok) throw new Error(`Upload failed for ${pf.file.name}.`);
            const fin = await finalizeResourceUpload({ assetId: presign.data.assetId });
            if (fin?.serverError) throw new Error(fin.serverError);
            attached.push({
              assetId: presign.data.assetId,
              title: pf.title.trim() || pf.file.name,
            });
          } catch (err) {
            toast.error(err instanceof Error ? err.message : `Couldn't upload ${pf.file.name}.`);
          }
        }
        if (attached.length > 0) {
          const res = await attachLessonResources({
            tenantSlug,
            courseId,
            lessonId: data.lessonId,
            resources: attached,
          });
          if (res?.serverError) toast.error(res.serverError);
        }
        setPendingFiles([]);
      }
      if (type === "VIDEO" && uploads && !lessonId && data?.lessonId && !input.externalVideoUrl) {
        setSavedId(data.lessonId);
        toast.success("Lesson saved. Now add its video.");
        return;
      }
      toast.success("Lesson saved");
      close();
    },
    onError: showActionError,
  });

  function close() {
    setOpen(false);
    setSavedId(null);
  }

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const articleText = String(form.get("articleText") || "");
    const embedUrl = String(form.get("embedUrl") || "");
    execute({
      tenantSlug,
      courseId,
      sectionId,
      lessonId,
      type: type as never,
      title: String(form.get("title")),
      isFreePreview,
      releaseAfterDays: form.get("releaseAfterDays")
        ? Number(form.get("releaseAfterDays"))
        : null,
      durationSec: form.get("durationMin") ? Number(form.get("durationMin")) * 60 : null,
      // Always sent for the types that use it: the fields are pre-filled, so an
      // empty value means the author cleared it.
      body: type === "ARTICLE" ? articleText : type === "EMBED" ? embedUrl : undefined,
      externalVideoUrl: String(form.get("externalVideoUrl") || ""),
      labRef: type === "CODE_LAB" ? String(form.get("labRef") || "") || undefined : undefined,
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
      <DialogTrigger
        render={
          lesson ? (
            <Button variant="ghost" size="icon-sm" title="Edit lesson">
              <Pencil />
            </Button>
          ) : (
            <Button variant="outline" size="sm" className="mt-1 rounded-full">
              <Plus className="size-3.5" />
              Add lesson
            </Button>
          )
        }
      />
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{lesson ? "Edit lesson" : "Add lesson"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="title">Title</Label>
            <Input id="title" name="title" defaultValue={lesson?.title} required />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Type</Label>
              <Select value={type} onValueChange={(v) => setType(v ?? "")} disabled={Boolean(lessonId)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LESSON_TYPES.map((t) => (
                    <SelectItem key={t.value} value={t.value}>
                      {t.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {lesson?.video === "uploaded" ? (
              <div className="space-y-2">
                <p className="text-sm font-medium">Duration</p>
                <p className="text-sm text-muted-foreground">
                  {Math.max(1, Math.round((lesson.durationSec ?? 0) / 60))} min, from the video
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                <Label htmlFor="durationMin">Duration (min)</Label>
                <Input
                  id="durationMin"
                  name="durationMin"
                  type="number"
                  min={0}
                  defaultValue={lesson?.durationSec ? Math.round(lesson.durationSec / 60) : ""}
                />
              </div>
            )}
          </div>
          {type === "VIDEO" && uploads ? (
            lessonId ? (
              <LessonVideo
                tenantSlug={tenantSlug}
                lessonId={lessonId}
                uploads={uploads}
                hasUploadedVideo={lesson?.video === "uploaded"}
                hasLink={lesson?.video === "link"}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                Save the lesson first. Then you can upload its video here.
              </p>
            )
          ) : null}
          {type === "VIDEO" && (
            <div className="space-y-2">
              <Label htmlFor="externalVideoUrl">
                {uploads ? "Or paste a link to a video file" : "Link to a video file"}
              </Label>
              <Input
                id="externalVideoUrl"
                name="externalVideoUrl"
                type="url"
                placeholder="https://…"
              />
              <p className="text-xs text-muted-foreground">
                The address of the file itself, ending in .mp4. Anyone who has it can watch the video.
                {lesson?.video ? " Saving a new link replaces the present video." : ""}
              </p>
            </div>
          )}
          {type === "ARTICLE" && (
            <div className="space-y-2">
              <Label htmlFor="articleText">Article text</Label>
              <Textarea
                id="articleText"
                name="articleText"
                rows={8}
                defaultValue={lesson?.type === "ARTICLE" ? (lesson.body ?? "") : ""}
              />
            </div>
          )}
          {type === "CODE_LAB" && (
            <div className="space-y-2">
              <Label htmlFor="labRef">Fermion lab ID</Label>
              <Input id="labRef" name="labRef" defaultValue={lesson?.labRef ?? ""} />
            </div>
          )}
          {type === "RESOURCE" && (
            <div className="space-y-3">
              <div className="space-y-2">
                <Label htmlFor="resourceFiles">Files</Label>
                <Input
                  id="resourceFiles"
                  type="file"
                  accept={RESOURCE_ACCEPT}
                  multiple
                  onChange={(e) => {
                    const picked = Array.from(e.target.files ?? []).map((file) => ({
                      file,
                      title: "",
                    }));
                    e.target.value = "";
                    setPendingFiles((prev) => [...prev, ...picked].slice(0, 20));
                  }}
                />
                <p className="text-xs text-muted-foreground">
                  Documents, images or archives · max 25 MB each · up to 20 files
                </p>
              </div>
              {pendingFiles.length > 0 && (
                <div className="space-y-1.5">
                  <Label>New files</Label>
                  {pendingFiles.map((pf, idx) => (
                    <div key={`${pf.file.name}-${idx}`} className="flex items-center gap-2">
                      <Input
                        placeholder={`Title for ${pf.file.name}`}
                        value={pf.title}
                        onChange={(e) =>
                          setPendingFiles((prev) =>
                            prev.map((p, i) =>
                              i === idx ? { ...p, title: e.target.value } : p,
                            ),
                          )
                        }
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() =>
                          setPendingFiles((prev) => prev.filter((_, i) => i !== idx))
                        }
                      >
                        <X />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
              {(lesson?.resources.length ?? 0) > 0 && (
                <div className="space-y-1.5">
                  <Label>Attached</Label>
                  {lesson!.resources.map((r) => (
                    <div
                      key={r.id}
                      className="flex items-center justify-between rounded-lg border border-border px-3 py-1.5 text-sm"
                    >
                      <span className="truncate">{r.title || "(untitled)"}</span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={detach.isPending}
                        onClick={() =>
                          detach.execute({ tenantSlug, courseId, resourceId: r.id })
                        }
                      >
                        Remove
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {type === "EMBED" && (
            <div className="space-y-2">
              <Label htmlFor="embedUrl">Embed URL</Label>
              <Input
                id="embedUrl"
                name="embedUrl"
                type="url"
                required
                pattern="https://.*"
                placeholder="https://"
                defaultValue={lesson?.type === "EMBED" ? (lesson.body ?? "") : ""}
              />
              <p className="text-xs text-muted-foreground">{EMBED_HELP}</p>
            </div>
          )}
          <div className="grid grid-cols-2 items-end gap-4">
            <div className="space-y-2">
              <Label htmlFor="releaseAfterDays">Drip: release after (days)</Label>
              <Input
                id="releaseAfterDays"
                name="releaseAfterDays"
                type="number"
                min={0}
                defaultValue={lesson?.releaseAfterDays ?? ""}
              />
            </div>
            <div className="flex items-center gap-2 pb-1">
              <Switch checked={isFreePreview} onCheckedChange={setIsFreePreview} />
              <Label>Free preview</Label>
            </div>
          </div>
          <Button type="submit" disabled={isPending} className="w-full rounded-full">
            {isPending ? "Saving…" : "Save lesson"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
