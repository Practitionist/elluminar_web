"use client";

import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { saveMarkingGuide, saveProjectBrief, saveProjectSteps } from "@/actions/projects";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  includedReviewsText,
  MAX_CRITERIA,
  MAX_INCLUDED_REVIEWS,
  MAX_STEPS,
  MIN_INCLUDED_REVIEWS,
} from "@/lib/learning/project-content";

type Step = {
  title: string;
  description: string;
  expectedWeek: number | null;
  isReviewCheckpoint: boolean;
  deliverables: string[];
};
type Level = { label: string; description: string; scoreBps: number };
type Criterion = { name: string; description: string; weightBps: number; levels: Level[] };

const CARD = "rounded-2xl border border-border bg-card p-6";

/**
 * A list whose rows can be changed, moved up or down, removed and added. Rows are matched to their
 * inputs by key, so moving or removing one never mixes up what was typed.
 */
function useRows<T>(initial: T[]) {
  const [rows, setRows] = useState(() => initial.map((value, key) => ({ key, value })));
  return {
    rows,
    values: rows.map((r) => r.value),
    add: (value: T) =>
      setRows((all) => [...all, { key: Math.max(-1, ...all.map((r) => r.key)) + 1, value }]),
    remove: (index: number) => setRows((all) => all.filter((_, i) => i !== index)),
    change: (index: number, patch: Partial<T>) =>
      setRows((all) =>
        all.map((r, i) => (i === index ? { ...r, value: { ...r.value, ...patch } } : r)),
      ),
    move: (index: number, by: -1 | 1) =>
      setRows((all) => {
        const next = [...all];
        const [row] = next.splice(index, 1);
        next.splice(index + by, 0, row!);
        return next;
      }),
  };
}

function RowButtons({
  name,
  index,
  count,
  onMove,
  onRemove,
}: {
  name: string;
  index: number;
  count: number;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  return (
    <div className="flex shrink-0 gap-1">
      <Button
        type="button"
        size="icon"
        variant="ghost"
        aria-label={`Move ${name} up`}
        disabled={index === 0}
        onClick={() => onMove(-1)}
      >
        <ArrowUp className="size-4" />
      </Button>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        aria-label={`Move ${name} down`}
        disabled={index === count - 1}
        onClick={() => onMove(1)}
      >
        <ArrowDown className="size-4" />
      </Button>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        aria-label={`Remove ${name}`}
        onClick={onRemove}
      >
        <Trash2 className="size-4" />
      </Button>
    </div>
  );
}

/** The version being edited: which one, and as it was when the page was loaded. */
type Editing = {
  tenantSlug: string;
  projectId: string;
  state: "draft" | "waiting" | "approved";
  seen: { versionId: string; updatedAt: Date };
};

/** An edit takes a version back from our team, so the author says yes first. */
const confirmEdit = (state: Editing["state"]) =>
  state !== "waiting" ||
  window.confirm(
    "This version is waiting for our team. Saving takes it back, and you then send it for approval again. Save?",
  );

function useSaved() {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  return {
    /** The saved version replaces the form once it has loaded, so nothing can be typed until then. */
    refreshing,
    onSuccess: () => {
      toast.success("Saved");
      startRefresh(() => router.refresh());
    },
    onError: ({ error }: { error: { serverError?: string } }) =>
      toast.error(error.serverError ?? "Check the fields and try again."),
  };
}

export function BriefEditor({ tenantSlug, projectId, state, seen, brief }: Editing & { brief: string }) {
  const { refreshing, ...onSaved } = useSaved();
  const save = useAction(saveProjectBrief, onSaved);
  const saving = save.isPending || refreshing;
  return (
    <form
      className={CARD}
      onSubmit={(e) => {
        e.preventDefault();
        if (!confirmEdit(state)) return;
        const form = new FormData(e.currentTarget);
        save.execute({ tenantSlug, projectId, seen, brief: String(form.get("brief")) });
      }}
    >
      <fieldset disabled={saving} className="min-w-0 space-y-3">
        <Label htmlFor="brief" className="text-base font-extrabold">
          Brief
        </Label>
        <Textarea
          id="brief"
          name="brief"
          rows={8}
          defaultValue={brief}
          minLength={50}
          maxLength={20000}
          required
        />
        <Button type="submit" className="rounded-full">
          {saving ? "Saving…" : "Save brief"}
        </Button>
      </fieldset>
    </form>
  );
}

export function StepsEditor({
  tenantSlug,
  projectId,
  state,
  seen,
  includedReviews,
  steps,
}: Editing & {
  includedReviews: number;
  steps: Step[];
}) {
  const [reviews, setReviews] = useState(includedReviews);
  const list = useRows(steps);
  const { refreshing, ...onSaved } = useSaved();
  const save = useAction(saveProjectSteps, onSaved);
  const saving = save.isPending || refreshing;

  return (
    <form
      className={CARD}
      onSubmit={(e) => {
        e.preventDefault();
        if (!confirmEdit(state)) return;
        save.execute({
          tenantSlug,
          projectId,
          seen,
          includedReviews: reviews,
          steps: list.values.map((s) => ({
            ...s,
            deliverables: s.deliverables.map((d) => d.trim()).filter(Boolean),
          })),
        });
      }}
    >
      <fieldset disabled={saving} className="min-w-0">
        <div className="text-base font-extrabold">Steps and mentor reviews</div>
        <div className="mt-4 max-w-xs space-y-2">
          <Label htmlFor="includedReviews">Mentor reviews in the price</Label>
          <Input
            id="includedReviews"
            type="number"
            min={MIN_INCLUDED_REVIEWS}
            max={MAX_INCLUDED_REVIEWS}
            value={reviews}
            onChange={(e) => setReviews(Number(e.target.value))}
            required
          />
        </div>
        <p className="text-muted-foreground mt-2 text-sm">
          {reviews >= MIN_INCLUDED_REVIEWS ? `${includedReviewsText(reviews)} ` : ""}The student
          checks the other steps alone and doesn&apos;t wait for anyone. The price has to cover
          every review you include.
        </p>

        <ol className="mt-4 space-y-3">
          {list.rows.map(({ key, value: step }, i) => (
            <li key={key} className="border-border space-y-3 rounded-xl border p-4">
              <div className="flex items-end gap-2">
                <div className="flex-1 space-y-2">
                  <Label htmlFor={`step-${key}`}>Step {i + 1}</Label>
                  <Input
                    id={`step-${key}`}
                    value={step.title}
                    minLength={3}
                    maxLength={140}
                    required
                    onChange={(e) => list.change(i, { title: e.target.value })}
                  />
                </div>
                <RowButtons
                  name={`step ${i + 1}`}
                  index={i}
                  count={list.rows.length}
                  onMove={(by) => list.move(i, by)}
                  onRemove={() => list.remove(i)}
                />
              </div>
              <Textarea
                aria-label={`What to do in step ${i + 1}`}
                placeholder="What the student does in this step"
                rows={2}
                maxLength={4000}
                value={step.description}
                onChange={(e) => list.change(i, { description: e.target.value })}
              />
              <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
                <div className="space-y-2">
                  <Label htmlFor={`deliverables-${key}`}>
                    What to hand in, separated by commas
                  </Label>
                  <Input
                    id={`deliverables-${key}`}
                    defaultValue={step.deliverables.join(", ")}
                    onChange={(e) => list.change(i, { deliverables: e.target.value.split(",") })}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor={`week-${key}`}>Week</Label>
                  <Input
                    id={`week-${key}`}
                    type="number"
                    min={1}
                    max={52}
                    value={step.expectedWeek ?? ""}
                    onChange={(e) =>
                      list.change(i, {
                        expectedWeek: e.target.value ? Number(e.target.value) : null,
                      })
                    }
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={step.isReviewCheckpoint}
                  onChange={(e) => list.change(i, { isReviewCheckpoint: e.target.checked })}
                />
                A mentor reviews this step
                {step.isReviewCheckpoint ? "" : " (now: the student checks it alone)"}
              </label>
            </li>
          ))}
        </ol>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            className="rounded-full"
            disabled={list.rows.length >= MAX_STEPS}
            onClick={() =>
              list.add({
                title: "",
                description: "",
                expectedWeek: null,
                isReviewCheckpoint: false,
                deliverables: [],
              })
            }
          >
            <Plus className="size-4" /> Add a step
          </Button>
          <Button type="submit" className="rounded-full" disabled={saving}>
            {saving ? "Saving…" : "Save steps"}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}

const toBps = (percent: string) => Math.round(Number(percent) * 100);

export function MarkingGuideEditor({
  tenantSlug,
  projectId,
  state,
  seen,
  criteria,
}: Editing & {
  criteria: Criterion[];
}) {
  const list = useRows(criteria);
  const { refreshing, ...onSaved } = useSaved();
  const save = useAction(saveMarkingGuide, onSaved);
  const saving = save.isPending || refreshing;
  const total = list.values.reduce((sum, c) => sum + c.weightBps, 0);

  return (
    <form
      className={CARD}
      onSubmit={(e) => {
        e.preventDefault();
        if (!confirmEdit(state)) return;
        save.execute({ tenantSlug, projectId, seen, criteria: list.values });
      }}
    >
      <fieldset disabled={saving} className="min-w-0">
        <div className="text-base font-extrabold">Marking guide</div>
        <p className="text-muted-foreground mt-1 text-sm">
          What the mentor marks, how much each part counts, and what each level means. Students can
          read it before they start.
        </p>
        <p
          role="status"
          className={`mt-2 text-sm font-semibold ${total === 10_000 ? "" : "text-destructive"}`}
        >
          The weights add up to {total / 100}%.
          {total === 10_000 ? "" : " They must add up to 100%."}
        </p>
        <ol className="mt-4 space-y-3">
          {list.rows.map(({ key, value: c }, i) => {
            const setLevel = (at: number, patch: Partial<Level>) =>
              list.change(i, {
                levels: c.levels.map((l, j) => (j === at ? { ...l, ...patch } : l)),
              });
            return (
              <li key={key} className="border-border space-y-3 rounded-xl border p-4">
                <div className="flex items-end gap-2">
                  <div className="flex-1 space-y-2">
                    <Label htmlFor={`criterion-${key}`}>Criterion {i + 1}</Label>
                    <Input
                      id={`criterion-${key}`}
                      value={c.name}
                      minLength={2}
                      maxLength={140}
                      required
                      onChange={(e) => list.change(i, { name: e.target.value })}
                    />
                  </div>
                  <div className="w-28 space-y-2">
                    <Label htmlFor={`weight-${key}`}>Weight (%)</Label>
                    <Input
                      id={`weight-${key}`}
                      type="number"
                      min={0.01}
                      max={100}
                      step={0.01}
                      defaultValue={c.weightBps ? c.weightBps / 100 : ""}
                      required
                      onChange={(e) => list.change(i, { weightBps: toBps(e.target.value) })}
                    />
                  </div>
                  <RowButtons
                    name={`criterion ${i + 1}`}
                    index={i}
                    count={list.rows.length}
                    onMove={(by) => list.move(i, by)}
                    onRemove={() => list.remove(i)}
                  />
                </div>
                <Input
                  aria-label={`What criterion ${i + 1} means`}
                  placeholder="What the mentor looks for"
                  maxLength={2000}
                  value={c.description}
                  onChange={(e) => list.change(i, { description: e.target.value })}
                />
                {c.levels.map((level, j) => (
                  <div key={j} className="flex flex-wrap items-center gap-2">
                    <Input
                      aria-label={`Name of level ${j + 1} of criterion ${i + 1}`}
                      placeholder="Level, for example Meets"
                      className="w-40"
                      maxLength={80}
                      required
                      value={level.label}
                      onChange={(e) => setLevel(j, { label: e.target.value })}
                    />
                    <Input
                      aria-label={`Score of level ${j + 1} of criterion ${i + 1}, in percent`}
                      type="number"
                      min={0}
                      max={100}
                      step={0.01}
                      className="w-24"
                      required
                      value={level.scoreBps / 100}
                      onChange={(e) => setLevel(j, { scoreBps: toBps(e.target.value) })}
                    />
                    <span className="text-sm">%</span>
                    <Input
                      aria-label={`What level ${j + 1} of criterion ${i + 1} means`}
                      placeholder="What work at this level looks like"
                      className="min-w-40 flex-1"
                      maxLength={1000}
                      value={level.description}
                      onChange={(e) => setLevel(j, { description: e.target.value })}
                    />
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={`Remove level ${j + 1} of criterion ${i + 1}`}
                      onClick={() =>
                        list.change(i, { levels: c.levels.filter((_, at) => at !== j) })
                      }
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                ))}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={c.levels.length >= 6}
                  onClick={() =>
                    list.change(i, {
                      levels: [...c.levels, { label: "", description: "", scoreBps: 0 }],
                    })
                  }
                >
                  <Plus className="size-4" /> Add a level
                </Button>
              </li>
            );
          })}
        </ol>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            className="rounded-full"
            disabled={list.rows.length >= MAX_CRITERIA}
            onClick={() => list.add({ name: "", description: "", weightBps: 0, levels: [] })}
          >
            <Plus className="size-4" /> Add a criterion
          </Button>
          <Button type="submit" className="rounded-full" disabled={saving}>
            {saving ? "Saving…" : "Save marking guide"}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
