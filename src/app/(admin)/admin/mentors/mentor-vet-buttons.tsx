"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { setMentorTerms, vetMentor } from "@/actions/mentor";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { MentorLevel, MentorStatus } from "@/generated/prisma/enums";
import { mayDecide, MENTOR_LIMIT_MAX, MENTOR_REASON_MAX } from "@/lib/learning/mentor-decisions";

const useDecision = () =>
  useAction(vetMentor, {
    onSuccess: () => toast.success("Decision recorded"),
    onError: ({ error }) =>
      toast.error(error.serverError ?? error.validationErrors?._errors?.[0] ?? "That did not work."),
  });

function LevelSelect({ level, onChange }: { level: MentorLevel; onChange: (level: MentorLevel) => void }) {
  return (
    <Select value={level} onValueChange={(v) => onChange((v as MentorLevel | null) ?? "ASSOCIATE")}>
      <SelectTrigger className="w-32" aria-label="Level">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="ASSOCIATE">Associate</SelectItem>
        <SelectItem value="SENIOR">Senior</SelectItem>
        <SelectItem value="PRINCIPAL">Principal</SelectItem>
      </SelectContent>
    </Select>
  );
}

/** Refuses an applicant or suspends a mentor, with the words that person reads. */
function WithReason({
  mentorProfileId,
  decision,
  label,
  warning,
}: {
  mentorProfileId: string;
  decision: "REFUSED" | "SUSPENDED";
  label: string;
  warning?: string;
}) {
  const [open, setOpen] = useState(false);
  const { execute, isPending } = useDecision();
  if (!open) {
    return (
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        {label}
      </Button>
    );
  }
  return (
    <form
      className="w-full space-y-2 text-left whitespace-normal"
      onSubmit={(e) => {
        e.preventDefault();
        const reason = String(new FormData(e.currentTarget).get("reason"));
        execute({ mentorProfileId, decision, reason });
      }}
    >
      {warning ? <p className="text-sm font-semibold">{warning}</p> : null}
      <Label htmlFor={`reason-${mentorProfileId}`}>Why? The person reads this. Name nobody else.</Label>
      <Textarea id={`reason-${mentorProfileId}`} name="reason" required maxLength={MENTOR_REASON_MAX} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" variant="destructive" disabled={isPending}>
          {label}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Go back
        </Button>
      </div>
    </form>
  );
}

export function MentorVetButtons({ mentorProfileId, level: asked }: { mentorProfileId: string; level: MentorLevel }) {
  const [level, setLevel] = useState<MentorLevel>(asked);
  const { execute, isPending } = useDecision();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <LevelSelect level={level} onChange={setLevel} />
      <Button
        size="sm"
        disabled={isPending}
        onClick={() => execute({ mentorProfileId, decision: "ACTIVE", level })}
      >
        Approve
      </Button>
      <WithReason mentorProfileId={mentorProfileId} decision="REFUSED" label="Refuse" />
    </div>
  );
}

export function MentorControls({
  mentor,
}: {
  mentor: { id: string; status: MentorStatus; level: MentorLevel; maxActiveRuns: number; running: number };
}) {
  const { id: mentorProfileId, status, running } = mentor;
  const { execute, isPending } = useDecision();
  const decide = (decision: "ACTIVE" | "PAUSED" | "IN_REVIEW", label: string) =>
    mayDecide(status, decision) ? (
      <Button size="sm" variant="outline" disabled={isPending} onClick={() => execute({ mentorProfileId, decision })}>
        {label}
      </Button>
    ) : null;
  return (
    <div className="flex flex-wrap items-end gap-2">
      {decide("PAUSED", "Pause")}
      {decide("ACTIVE", status === "PAUSED" ? "End the pause" : "Let them mentor again")}
      {decide("IN_REVIEW", "Look at it again")}
      {mayDecide(status, "SUSPENDED") ? (
        <>
          <MentorTerms key={`${mentor.level}-${mentor.maxActiveRuns}`} mentor={mentor} />
          <WithReason
            mentorProfileId={mentorProfileId}
            decision="SUSPENDED"
            label="Suspend"
            warning={
              running > 0
                ? `Projects that lose their mentor now: ${running}. Their students are told and wait. Give each a new mentor on the page Projects & mentors.`
                : "They have no student now, so no project is touched."
            }
          />
        </>
      ) : null}
    </div>
  );
}

function MentorTerms({
  mentor,
}: {
  mentor: { id: string; level: MentorLevel; maxActiveRuns: number };
}) {
  const [level, setLevel] = useState<MentorLevel>(mentor.level);
  const { execute, isPending } = useAction(setMentorTerms, {
    onSuccess: () => toast.success("Saved. Fees that were agreed stay as they are."),
    onError: ({ error }) => toast.error(error.serverError ?? "That did not work."),
  });
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        execute({
          mentorProfileId: mentor.id,
          level,
          maxActiveRuns: Number(new FormData(e.currentTarget).get("limit")),
          seen: { level: mentor.level, maxActiveRuns: mentor.maxActiveRuns },
        });
      }}
    >
      <LevelSelect level={level} onChange={setLevel} />
      <div className="space-y-1">
        <Label htmlFor={`limit-${mentor.id}`} className="text-xs">
          Students at once
        </Label>
        <Input
          id={`limit-${mentor.id}`}
          name="limit"
          type="number"
          required
          min={1}
          max={MENTOR_LIMIT_MAX}
          defaultValue={mentor.maxActiveRuns}
          className="w-24"
        />
      </div>
      <Button type="submit" size="sm" variant="outline" disabled={isPending}>
        Save
      </Button>
    </form>
  );
}
