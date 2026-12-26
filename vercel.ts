import type { VercelConfig } from "@vercel/config/v1";

/**
 * Vercel project configuration (ADR 0002). The production branch (`prod`), environment
 * variables and domains are project settings, not file settings: see
 * docs/deployment/01-deployment-runbook.md, section 6.
 *
 * Vercel Schedules (beta) run both jobs: active in production, inactive on previews unless
 * someone enables them there. Vercel sends `Authorization: Bearer $CRON_SECRET`; without that
 * variable both routes answer 401, so the jobs stay off until it is set.
 */
export const config: VercelConfig = {
  framework: "nextjs",
  // The check stops a live branch from building ahead of its database; pull request previews skip it.
  buildCommand: "pnpm exec tsx scripts/ci/database-ready.mts && pnpm build",
  // Mumbai, next to the database (ap-south-1).
  regions: ["bom1"],
  schedules: {
    "daily-maintenance": {
      schedule: "0 0 * * *",
      path: "/api/cron/maintenance",
      requestMethod: "GET",
    },
    "money-sweep": {
      // The Hobby minimum, and Hobby adds up to 15 minutes of jitter. On Pro, before taking
      // real payments, change this to every 10 minutes.
      schedule: "*/15 * * * *",
      path: "/api/cron/sweep",
      requestMethod: "GET",
    },
  },
};
