import "server-only";

import * as Sentry from "@sentry/nextjs";

/**
 * A run of a timer: its steps one after the other, inside the time the function has. Each step has time of its own that no
 * other step can take, so a slow service holds up only the step that asks it. What a step leaves over goes to the next one.
 */

/** What the host gives one call. Both routes state the same number (`maxDuration`). */
export const FUNCTION_SECONDS = 300;
/** What all steps get together. The rest is for starting, the check-in and the answer. */
export const RUN_SECONDS = 280;

/** The moment, in milliseconds, from which a step begins nothing new. Infinity: it was not called by a timer. */
export type Until = number;
export const timeIsUp = (until: Until) => Date.now() >= until;

export type TimedStep = {
  /** For at least so many seconds it can begin something new. */
  begins: number;
  /** So long the last thing may then take. After that the run goes on without the step. */
  ends: number;
  run: (until: Until) => Promise<object>;
};

export const secondsOf = (steps: Record<string, TimedStep>) =>
  Object.values(steps).reduce((sum, { begins, ends }) => sum + begins + ends, 0);

/**
 * Runs every step. One that fails, or does not end in its time, is reported and named in `failedSteps`, and the others still
 * run. One that did not end may go on beside the next: every step can be repeated and run twice at once.
 */
export async function runSteps(steps: Record<string, TimedStep>, cron: string) {
  const startedAt = Date.now();
  const results: Record<string, object> = {};
  const failedSteps: string[] = [];
  /** They stopped because their time was up. The next run goes on. */
  const cutShort: string[] = [];
  let kept = secondsOf(steps);
  for (const [name, { begins, ends, run }] of Object.entries(steps)) {
    kept -= begins + ends;
    // As late as the steps after it allow.
    const end = startedAt + (RUN_SECONDS - kept) * 1_000;
    const until = end - ends * 1_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      results[name] = await Promise.race([
        run(until),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("a step did not end in its time")), end - Date.now());
        }),
      ]);
      if (timeIsUp(until)) cutShort.push(name);
    } catch (err) {
      failedSteps.push(name);
      Sentry.captureException(err, { tags: { cron, step: name } });
    } finally {
      clearTimeout(timer);
    }
  }
  return { results, failedSteps, cutShort };
}
