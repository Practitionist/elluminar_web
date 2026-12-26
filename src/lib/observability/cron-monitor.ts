import * as Sentry from "@sentry/nextjs";

/**
 * Schedules as declared in `vercel.ts` (`tests/unit/cron-routes.test.ts` keeps them equal),
 * so Sentry reports a run that never came. Vercel Hobby starts a run up to 15 minutes late.
 */
const MONITORS = {
  "daily-maintenance": { schedule: "0 0 * * *", checkinMargin: 30, maxRuntime: 10 },
  "money-sweep": { schedule: "*/15 * * * *", checkinMargin: 20, maxRuntime: 10 },
} as const;

/**
 * Runs a job under its Sentry cron monitor. The check-in is an error when any step
 * failed, even though the job itself reported each failure and carried on.
 */
export async function runMonitored<T extends { failedSteps: string[] }>(
  name: keyof typeof MONITORS,
  job: () => Promise<T>,
): Promise<T> {
  const { schedule, checkinMargin, maxRuntime } = MONITORS[name];
  let outcome: T | undefined;
  try {
    await Sentry.withMonitor(
      name,
      async () => {
        outcome = await job();
        if (outcome.failedSteps.length > 0) throw new Error("some steps failed");
      },
      {
        schedule: { type: "crontab", value: schedule },
        checkinMargin,
        maxRuntime,
        timezone: "Etc/UTC",
      },
    );
  } catch (err) {
    if (!outcome) throw err;
  }
  return outcome!;
}
