"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { finalizeProjectRun, reviewStepSubmission } from "@/actions/project-work";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatScore, markingGaps, overallScoreBps } from "@/lib/learning/marking";

export type FormCriterion = {
  id: string;
  name: string;
  weightBps: number;
  levels: Array<{ id: string; label: string; scoreBps: number }>;
};

/** What was typed, per criterion. An empty field is no score, never a zero. */
type Typed = Record<string, string>;

function toScores(criteria: FormCriterion[], typed: Typed) {
  return criteria.flatMap((c) => {
    const text = (typed[c.id] ?? "").trim();
    return text ? [{ rubricCriterionId: c.id, scoreBps: Math.round(Number(text) * 100) }] : [];
  });
}
const outOfRange = (scores: Array<{ scoreBps: number }>) =>
  scores.some((s) => !(s.scoreBps >= 0 && s.scoreBps <= 10_000));

/** One score from 0 to 100% per criterion, with the levels of the guide as shortcuts. */
function CriterionScores({
  idPrefix,
  criteria,
  typed,
  onChange,
}: {
  idPrefix: string;
  criteria: FormCriterion[];
  typed: Typed;
  onChange: (typed: Typed) => void;
}) {
  const scores = toScores(criteria, typed);
  const overall = overallScoreBps(criteria, scores);
  const left = criteria.length - scores.length;
  return (
    <div className="space-y-3">
      {criteria.map((c) => (
        <div key={c.id} className="flex flex-wrap items-center gap-2 text-sm">
          <Label htmlFor={`${idPrefix}-${c.id}`} className="min-w-40 flex-1">
            {c.name} (counts for {c.weightBps / 100}%)
          </Label>
          {c.levels.map((l) => (
            <Button
              key={l.id}
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onChange({ ...typed, [c.id]: String(l.scoreBps / 100) })}
            >
              {l.label} {l.scoreBps / 100}%
            </Button>
          ))}
          <Input
            id={`${idPrefix}-${c.id}`}
            type="number"
            min={0}
            max={100}
            placeholder="0 to 100"
            className="w-28"
            value={typed[c.id] ?? ""}
            onChange={(e) => onChange({ ...typed, [c.id]: e.target.value })}
          />
        </div>
      ))}
      <p className="text-sm font-medium" aria-live="polite">
        {overall === null
          ? `Overall result: appears when every criterion has a score (${left} left).`
          : `Overall result: ${formatScore(overall)}, from the weights.`}
      </p>
    </div>
  );
}

export function ReviewForm({
  projectReviewId,
  criteria,
}: {
  projectReviewId: string;
  criteria: FormCriterion[];
}) {
  const router = useRouter();
  const [typed, setTyped] = useState<Typed>({});
  const { execute, isPending } = useAction(reviewStepSubmission, {
    onSuccess: () => {
      toast.success("Review submitted");
      router.refresh();
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });

  function submit(decision: "APPROVED" | "CHANGES_REQUESTED", form: HTMLFormElement) {
    const data = new FormData(form);
    const summary = String(data.get("summary") || "");
    if (summary.length < 10) {
      toast.error("Write at least a couple of sentences of feedback.");
      return;
    }
    const scores = toScores(criteria, typed);
    if (outOfRange(scores)) {
      toast.error("Scores go from 0 to 100.");
      return;
    }
    // The action takes points out of the criterion's weight.
    const rubricScores = scores.map((score) => {
      const max = criteria.find((c) => c.id === score.rubricCriterionId)!.weightBps / 100;
      return {
        rubricCriterionId: score.rubricCriterionId,
        score: Math.min(max, (score.scoreBps * max) / 10_000),
      };
    });
    execute({ projectReviewId, decision, summary, rubricScores });
  }

  return (
    <form className="space-y-3 rounded-md border p-3">
      <p className="text-muted-foreground text-xs">
        Scores are optional in a step review. The final marking needs one for every criterion.
      </p>
      <CriterionScores
        idPrefix={projectReviewId}
        criteria={criteria}
        typed={typed}
        onChange={setTyped}
      />
      <Textarea
        name="summary"
        rows={4}
        placeholder="What's strong, what must change, and why — the student sees this verbatim."
        required
      />
      <div className="flex gap-2">
        <Button
          type="button"
          disabled={isPending}
          onClick={(e) => submit("APPROVED", e.currentTarget.form!)}
        >
          Approve step
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={isPending}
          onClick={(e) => submit("CHANGES_REQUESTED", e.currentTarget.form!)}
        >
          Request changes
        </Button>
      </div>
    </form>
  );
}

export function FinalizeForm({
  projectRunId,
  criteria,
  stepSubmissionIds,
}: {
  projectRunId: string;
  criteria: FormCriterion[];
  /** The hand-ins this page shows. The marking is refused when there is newer work. */
  stepSubmissionIds: string[];
}) {
  const router = useRouter();
  const [typed, setTyped] = useState<Typed>({});
  const { execute, isPending } = useAction(finalizeProjectRun, {
    onSuccess: () => {
      toast.success("Final marking recorded");
      router.refresh();
    },
    onError: ({ error }) => {
      toast.error(error.serverError ?? "Failed");
      // Shows work handed in meanwhile. What the mentor typed stays.
      router.refresh();
    },
  });

  function submit(decision: "PASS" | "FAIL", form: HTMLFormElement) {
    const data = new FormData(form);
    const summary = String(data.get("finalSummary") || "");
    const scores = toScores(criteria, typed);
    const gaps = markingGaps(criteria, scores);
    if (gaps || outOfRange(scores)) {
      toast.error(gaps ?? "Scores go from 0 to 100.");
      return;
    }
    if (summary.length < 20) {
      toast.error("The final summary needs at least a few sentences.");
      return;
    }
    if (
      !window.confirm(
        decision === "PASS"
          ? "Confirm PASS? This issues the credential and your mentor fee."
          : "Confirm FAIL? This finalizes the project.",
      )
    )
      return;
    execute({ projectRunId, decision, summary, scores, stepSubmissionIds });
  }

  return (
    <form className="space-y-3">
      <CriterionScores idPrefix="final" criteria={criteria} typed={typed} onChange={setTyped} />
      <p className="text-muted-foreground text-xs">
        If the student passes, these scores appear on their public credential page unless they hide
        them. What you write below is for the student only.
      </p>
      <Textarea
        name="finalSummary"
        rows={4}
        placeholder="Overall assessment: production-readiness, strengths, growth areas."
      />
      <div className="flex gap-2">
        <Button type="button" disabled={isPending} onClick={(e) => submit("PASS", e.currentTarget.form!)}>
          {isPending ? "Saving…" : "PASS — verify this work"}
        </Button>
        <Button
          type="button"
          variant="destructive"
          disabled={isPending}
          onClick={(e) => submit("FAIL", e.currentTarget.form!)}
        >
          FAIL
        </Button>
      </div>
    </form>
  );
}
