"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { saveQuizAnswers, submitQuizAttempt } from "@/actions/learning";
import { Pill } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { QUIZ_TEXT_MAX } from "@/lib/validation/learning";

type Question = {
  id: string;
  type: string;
  prompt: string;
  options: string[];
  points: number;
};

type Answer = number | number[] | string;

export function QuizRunner({
  attemptId,
  courseId,
  lessonId,
  title,
  passPct,
  msLeft,
  savedAnswers,
  questions,
}: {
  attemptId: string;
  courseId: string;
  lessonId: string;
  title: string;
  passPct: number;
  /** Time left by the server's clock when the page was rendered. */
  msLeft: number | null;
  savedAnswers: Record<string, Answer>;
  questions: Question[];
}) {
  const router = useRouter();
  const [answers, setAnswers] = useState<Record<string, Answer>>(savedAnswers);
  const [result, setResult] = useState<{
    score: number;
    maxPoints: number;
    passed: boolean;
    results?: Record<string, boolean>;
  } | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [isPending, setPending] = useState(false);
  const [unsaved, setUnsaved] = useState(false);

  // Refs, because the timers below must see the latest answers.
  const latest = useRef(answers);
  const dirty = useRef(new Set<string>());
  const inFlight = useRef<string[]>([]);
  const submitting = useRef(false);
  const delayed = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** On `performance.now()`, so changing the device's clock changes nothing. */
  const deadline = useRef<number | null>(null);

  const pick = (ids: Iterable<string>) =>
    Object.fromEntries([...ids].map((id) => [id, latest.current[id]!]));

  /** Sends the answers not yet saved. Only those, so an old tab does not overwrite newer ones. */
  async function save() {
    if (inFlight.current.length > 0 || submitting.current || dirty.current.size === 0) return;
    inFlight.current = [...dirty.current];
    dirty.current.clear();
    let saved = false;
    try {
      const response = await saveQuizAnswers({ attemptId, answers: pick(inFlight.current) });
      const data = response?.data;
      if (data) {
        saved = true;
        if (data.closed) router.refresh();
        else if (data.msLeft !== null) deadline.current = performance.now() + data.msLeft;
      }
    } catch {
      // Offline: kept below and retried.
    }
    if (!saved) for (const id of inFlight.current) dirty.current.add(id);
    inFlight.current = [];
    setUnsaved(!saved);
    if (saved) void save();
  }

  async function submit() {
    if (submitting.current) return;
    submitting.current = true;
    setPending(true);
    try {
      const response = await submitQuizAttempt({
        attemptId,
        answers: pick(new Set([...inFlight.current, ...dirty.current])),
      });
      if (response?.data) {
        // Nothing left to save: a late save would find the attempt closed and reload the result away.
        dirty.current.clear();
        clearTimeout(delayed.current);
        setResult(response.data);
      } else {
        toast.error(response?.serverError ?? "Submit failed");
        // Graded elsewhere (another tab, or the time ran out): the page then shows the result.
        router.refresh();
      }
    } catch {
      toast.error("Couldn't reach the server. Check your connection.");
    }
    submitting.current = false;
    setPending(false);
  }

  useEffect(() => {
    if (result) return;
    if (msLeft !== null) deadline.current = performance.now() + msLeft;
    let ticks = 0;
    const tick = () => {
      // Every few seconds: retry what failed to save, or a time-up submit that did not get through.
      const retry = ticks++ % 5 === 0;
      if (deadline.current !== null) {
        const left = Math.ceil((deadline.current - performance.now()) / 1000);
        setSecondsLeft(Math.max(0, left));
        if (left <= 0) {
          if (retry || left === 0) void submit();
          return;
        }
      }
      if (retry) void save();
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => {
      clearInterval(id);
      clearTimeout(delayed.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [msLeft, result]);

  if (result) {
    return (
      <div className="rounded-2xl border border-border bg-card p-8 text-center">
        <Pill tone={result.passed ? "success" : "distinction"}>
          {result.passed ? "Passed 🎉" : "Not this time"}
        </Pill>
        <p className="mt-4 text-3xl font-extrabold tabular-nums">
          {result.score}/{result.maxPoints}
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          Pass mark: {passPct}%.{" "}
          {result.passed
            ? "This lesson is now marked complete."
            : "Review the material and try again."}
        </p>

        {result.results && (
          <div className="mt-6 space-y-2 text-left">
            <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Question review
            </h2>
            <ul className="space-y-1.5">
              {questions.map((q, i) => {
                const ok = result.results?.[q.id];
                return (
                  <li
                    key={q.id}
                    className="flex items-start gap-3 rounded-xl border border-border bg-background/60 px-3 py-2 text-sm"
                  >
                    <span
                      aria-hidden="true"
                      className={
                        ok
                          ? "font-bold text-success-subtle-foreground"
                          : "font-bold text-destructive-subtle-foreground"
                      }
                    >
                      {ok ? "\u2713" : "\u2717"}
                    </span>
                    <span className="flex-1">
                      <span className="font-semibold">{i + 1}.</span> {q.prompt}
                    </span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      {ok ? q.points : 0}/{q.points}
                    </span>
                    <span className="sr-only">{ok ? "Correct" : "Incorrect"}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        <Button
          render={<Link href={`/learn/courses/${courseId}?lesson=${lessonId}`} />}
          className="mt-5 rounded-full"
        >
          Back to course
        </Button>
      </div>
    );
  }

  const setAnswer = (qid: string, value: Answer, delayMs = 0) => {
    latest.current = { ...latest.current, [qid]: value };
    setAnswers(latest.current);
    dirty.current.add(qid);
    clearTimeout(delayed.current);
    delayed.current = setTimeout(() => void save(), delayMs);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="font-display text-xl font-medium tracking-tight">{title}</h1>
        {secondsLeft != null && (
          <Pill tone={secondsLeft < 60 ? "destructive" : "neutral"} className="font-mono">
            {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, "0")}
          </Pill>
        )}
      </div>

      {questions.map((q, i) => (
        <div key={q.id} className="rounded-2xl border border-border bg-card p-5">
          <p className="text-sm font-bold">
            {i + 1}. {q.prompt}{" "}
            <span className="font-semibold text-muted-foreground">({q.points} pts)</span>
          </p>
          <div className="mt-3 space-y-2">
            {(q.type === "SINGLE_CHOICE" || q.type === "TRUE_FALSE") &&
              q.options.map((opt, oi) => (
                <label key={oi} className="flex cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name={q.id}
                    checked={answers[q.id] === oi}
                    onChange={() => setAnswer(q.id, oi)}
                    className="accent-primary"
                  />
                  {opt}
                </label>
              ))}
            {q.type === "MULTI_CHOICE" &&
              q.options.map((opt, oi) => {
                const current = Array.isArray(answers[q.id])
                  ? (answers[q.id] as number[])
                  : [];
                return (
                  <label key={oi} className="flex cursor-pointer items-center gap-2 text-sm">
                    <Checkbox
                      checked={current.includes(oi)}
                      onCheckedChange={(checked) =>
                        setAnswer(
                          q.id,
                          checked
                            ? [...current, oi]
                            : current.filter((v) => v !== oi),
                        )
                      }
                    />
                    {opt}
                  </label>
                );
              })}
            {q.type === "SHORT_TEXT" && (
              <Input
                value={(answers[q.id] as string) ?? ""}
                onChange={(e) => setAnswer(q.id, e.target.value, 800)}
                onBlur={() => void save()}
                maxLength={QUIZ_TEXT_MAX}
                placeholder="Your answer"
              />
            )}
          </div>
        </div>
      ))}

      {unsaved && (
        <p role="status" className="text-sm font-semibold text-destructive-subtle-foreground">
          Your latest answers aren&apos;t saved yet. Trying again.
        </p>
      )}

      <Button
        className="w-full rounded-full"
        size="lg"
        disabled={isPending}
        onClick={() => void submit()}
      >
        {isPending ? "Grading…" : "Submit answers"}
      </Button>
    </div>
  );
}
