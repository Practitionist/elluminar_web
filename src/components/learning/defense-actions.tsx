"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { allowDefense, planDefense, recordDefense, reportDefense } from "@/actions/defense";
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
import { Textarea } from "@/components/ui/textarea";
import { parseIstDateTime } from "@/lib/ist";
import { FREE_MEET_HINT, MEETING_LINK_MESSAGE } from "@/lib/meeting-link";
import { DEFENSE_OUTCOMES, type KickoffOutcome } from "@/lib/validation/mentor";

/** `plannedAt`: the time it has now, as the field shows it. To change only the link, that time stays. */
export function PlanDefenseDialog({
  projectRunId,
  plannedAt = null,
}: {
  projectRunId: string;
  plannedAt?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const { execute, isPending } = useAction(planDefense, {
    onSuccess: () => {
      toast.success("Live defense saved. The student has been told.");
      setOpen(false);
    },
    onError: ({ error }) =>
      toast.error(error.serverError ?? (error.validationErrors ? MEETING_LINK_MESSAGE : "Failed")),
  });
  const title = plannedAt ? "Change live defense" : "Plan live defense";
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button size="sm" variant={plannedAt ? "outline" : "default"}>
            {title}
          </Button>
        }
      />
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            execute({
              projectRunId,
              startsAt: parseIstDateTime(String(data.get("startsAt"))),
              joinUrl: String(data.get("joinUrl")),
            });
          }}
          className="space-y-4"
        >
          <div className="space-y-2">
            <Label htmlFor={`defense-at-${projectRunId}`}>Start (IST)</Label>
            <Input
              id={`defense-at-${projectRunId}`}
              name="startsAt"
              type="datetime-local"
              defaultValue={plannedAt ?? undefined}
              required
            />
            <p className="text-muted-foreground text-xs">
              Agree on a time with the student first. They can&apos;t change their work between now and the call.
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor={`defense-link-${projectRunId}`}>Google Meet, Zoom or Teams link</Label>
            <Input
              id={`defense-link-${projectRunId}`}
              name="joinUrl"
              type="url"
              placeholder="https://meet.google.com/…"
              required
            />
            <p className="text-muted-foreground text-xs">
              Only the student and the mentor can join, through our page. Don&apos;t record the call. {FREE_MEET_HINT}
            </p>
          </div>
          <Button type="submit" disabled={isPending} className="w-full">
            {isPending ? "Saving…" : "Save"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Reports what happened at a call whose time has come. `outcomes`: what this person can report. */
export function DefenseReportButtons({
  projectRunId,
  callId,
  outcomes,
}: {
  projectRunId: string;
  callId: string;
  outcomes: KickoffOutcome[];
}) {
  const { execute, isPending } = useAction(reportDefense, {
    onSuccess: () => toast.success("Recorded. The other side has been told."),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  return (
    <div className="flex flex-wrap gap-2">
      {outcomes.map((outcome) => (
        <Button
          key={outcome}
          size="sm"
          variant="outline"
          disabled={isPending}
          onClick={() => {
            if (window.confirm(`${DEFENSE_OUTCOMES[outcome]}? The other side will be told.`)) {
              execute({ projectRunId, callId, outcome });
            }
          }}
        >
          {DEFENSE_OUTCOMES[outcome]}
        </Button>
      ))}
    </div>
  );
}

/** The mentor's PASS or FAIL of a defense, with the reason. */
export function RecordDefenseForm({ projectRunId, callId }: { projectRunId: string; callId: string }) {
  const router = useRouter();
  const { execute, isPending } = useAction(recordDefense, {
    onSuccess: () => {
      toast.success("Recorded. The student has been told.");
      router.refresh();
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  function submit(decision: "PASS" | "FAIL", form: HTMLFormElement) {
    const summary = String(new FormData(form).get("defenseSummary") || "").trim();
    if (summary.length < 20) {
      toast.error("Write at least a couple of sentences about why.");
      return;
    }
    if (window.confirm(`Record ${decision} for the live defense? You can't change it afterwards.`)) {
      execute({ projectRunId, callId, decision, summary });
    }
  }
  return (
    <form className="space-y-3" onSubmit={(e) => e.preventDefault()}>
      <div className="space-y-2">
        <Label htmlFor={`defense-why-${callId}`}>How did it go, and why?</Label>
        <Textarea
          id={`defense-why-${callId}`}
          name="defenseSummary"
          rows={4}
          placeholder="What you asked, what the student could explain, and what they could not. The student reads this."
        />
      </div>
      <div className="flex gap-2">
        <Button type="button" disabled={isPending} onClick={(e) => submit("PASS", e.currentTarget.form!)}>
          {isPending ? "Saving…" : "PASS the defense"}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={isPending}
          onClick={(e) => submit("FAIL", e.currentTarget.form!)}
        >
          FAIL the defense
        </Button>
      </div>
    </form>
  );
}

/** For staff, when the student has used the defenses that the project includes. */
export function AllowDefenseButton({ projectRunId, extraDefenses }: { projectRunId: string; extraDefenses: number }) {
  const { execute, isPending } = useAction(allowDefense, {
    onSuccess: () => toast.success("One more live defense allowed. The student and the mentor have been told."),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={isPending}
      onClick={() => {
        if (window.confirm("Allow one more live defense? The platform pays the mentor for it.")) {
          execute({ projectRunId, extraDefenses });
        }
      }}
    >
      Allow one more live defense
    </Button>
  );
}
