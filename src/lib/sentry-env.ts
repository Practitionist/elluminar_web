import { deployContext } from "./deploy-context";

/**
 * Where Sentry reports, and whether it reports at all.
 *
 * Both answers are derived from the Vercel environment (see
 * `deploy-context.ts`) rather than from `NODE_ENV`, because `NODE_ENV` cannot
 * tell the three cases apart that matter here: a Vercel production deploy, a
 * Vercel preview, and a local `next build && next start`. All three are
 * `NODE_ENV === "production"`.
 *
 * Why this exists: every Sentry config used to fall back to a hard-coded DSN and
 * set no `environment`, so a local `pnpm dev` reported into the production Sentry
 * project tagged `environment: development`. Over 30 days that was 563 local
 * events against 2 real ones, and PR previews were mislabelled `production`.
 */

/** Sentry's `environment` tag. Distinct per environment so previews are filterable. */
export type SentryEnvironment = "production" | "preview" | "development";

export function sentryEnvironment(): SentryEnvironment {
  const context = deployContext();
  return context === "local" ? "development" : context;
}

/**
 * Only Vercel production and preview deployments ship events.
 *
 * An allowlist, not `!== "local"`: an unrecognised or missing value falls
 * through to *disabled*, so the failure mode of a misconfigured build is silence
 * in Sentry rather than a laptop flooding the production project.
 *
 * Escape hatch: set `NEXT_PUBLIC_SENTRY_FORCE_ENABLE=true` to exercise Sentry
 * locally. It is `NEXT_PUBLIC_` so the same switch works on both client and
 * server; Next inlines it at build time.
 */
export function sentryEnabled(): boolean {
  if (process.env.NEXT_PUBLIC_SENTRY_FORCE_ENABLE === "true") return true;
  const ctx = deployContext();
  return ctx === "production" || ctx === "preview";
}
