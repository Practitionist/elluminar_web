/**
 * Values derived from Vercel's system variables when a build starts, and used by
 * `next.config.ts`.
 *
 * Returns nothing off Vercel, so CI and laptops are unaffected.
 */

type BuildEnv = Record<string, string | undefined>;

export function vercelBuildEnv(env: BuildEnv): Record<string, string> {
  if (env.VERCEL !== "1") return {};

  const production = env.VERCEL_ENV === "production";
  // Email goes to everyone only in `production`: never guess it.
  const context = production || env.VERCEL_ENV === "preview" ? env.VERCEL_ENV : undefined;

  // The branch URL, not the per-commit one: it is what the pull request comment links to and
  // it stays the same across pushes. An explicit NEXT_PUBLIC_APP_URL wins, so scope that
  // variable to Production (and to `dev` once it has a domain), never to all previews.
  const host = production
    ? env.VERCEL_PROJECT_PRODUCTION_URL
    : (env.VERCEL_BRANCH_URL ?? env.VERCEL_URL);
  const appUrl = env.NEXT_PUBLIC_APP_URL || (host ? `https://${host}` : undefined);

  return {
    ...(context ? { NEXT_PUBLIC_VERCEL_ENV: context } : {}),
    ...(appUrl ? { NEXT_PUBLIC_APP_URL: appUrl } : {}),
  };
}

/**
 * `X-Robots-Tag: noindex` rules for `next.config.ts`. Outside production every response
 * carries it. In production only the `*.vercel.app` addresses do, so the site becomes
 * indexable when it is served on a custom domain, with no further change.
 */
export function noindexRules(env: BuildEnv) {
  return [
    {
      source: "/(.*)",
      ...(env.VERCEL_ENV === "production"
        ? { has: [{ type: "host" as const, value: ".*\\.vercel\\.app" }] }
        : {}),
      headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
    },
  ];
}

/**
 * Extra origins the auth server accepts on a Vercel preview: this deployment's own two
 * addresses. Without them, signing in from the per-commit URL is refused, because the base
 * URL is the branch URL. Exact hosts only, and none in production.
 */
export function vercelPreviewOrigins(env: BuildEnv): string[] {
  if (env.VERCEL !== "1" || env.VERCEL_ENV !== "preview") return [];
  return [env.VERCEL_BRANCH_URL, env.VERCEL_URL]
    .filter((host): host is string => Boolean(host))
    .map((host) => `https://${host}`);
}
