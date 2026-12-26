// This file configures the initialization of Sentry on the client.
// The added config here will be used whenever a users loads a page in their browser.
// https://docs.sentry.io/platforms/javascript/guides/nextjs/

import * as Sentry from "@sentry/nextjs";

import {
  initConsentedReplay,
  stopReplayBeforeTokenPage,
} from "@/lib/observability/consented-replay";
import { sentryEnabled, sentryEnvironment } from "@/lib/sentry-env";
import { sentryPrivacyOptions } from "@/lib/sentry-privacy";

const tracesSampleRate = process.env.SENTRY_TRACES_SAMPLE_RATE
  ? Number(process.env.SENTRY_TRACES_SAMPLE_RATE)
  : process.env.NODE_ENV === "production"
    ? 0.1
    : 1;

Sentry.init({
  // No hard-coded fallback: an unset DSN must mean "do not report", not
  // "report into production". NEXT_PUBLIC_SENTRY_DSN is set in Vercel for production
  // and previews.
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,

  // Only Vercel deployments report. Without this a local `pnpm dev` ships
  // every console.error into the production project — see lib/sentry-env.ts.
  enabled: sentryEnabled(),

  // production / preview / development, from VERCEL_ENV. NODE_ENV cannot tell a
  // preview from production.
  environment: sentryEnvironment(),

  // Add optional integrations for additional features
  integrations: [
    // Surface console.error calls (e.g. React/Base UI warnings) as Sentry events.
    Sentry.captureConsoleIntegration({ levels: ["error"] }),
  ],

  // Define how likely traces are sampled. Adjust this value in production, or use tracesSampler for greater control.
  tracesSampleRate,
  // Enable logs to be sent to Sentry
  enableLogs: true,

  // Applied once replay is allowed to start: lib/observability/consented-replay.ts.
  // Define how likely Replay events are sampled.
  // This sets the sample rate to be 10%. You may want this to be 100% while
  // in development and sample at a lower rate in production
  replaysSessionSampleRate: 0.1,

  // Define how likely Replay events are sampled when an error occurs.
  replaysOnErrorSampleRate: 1.0,

  // What may be collected, and the removal of tokens from URLs: lib/sentry-privacy.ts.
  ...sentryPrivacyOptions,
});

if (sentryEnabled() && process.env.NEXT_PUBLIC_SENTRY_DSN) initConsentedReplay();

export function onRouterTransitionStart(
  ...args: Parameters<typeof Sentry.captureRouterTransitionStart>
) {
  stopReplayBeforeTokenPage(args[0]);
  Sentry.captureRouterTransitionStart(...args);
}
