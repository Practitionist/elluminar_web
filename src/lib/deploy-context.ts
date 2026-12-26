/**
 * Which environment this build is serving, in Vercel's `VERCEL_ENV` vocabulary.
 *
 * `next.config.ts` inlines `NEXT_PUBLIC_VERCEL_ENV` at build time (`vercel-build-env.ts`), so
 * browser and server code read the same value; `VERCEL_ENV` is the server's runtime fallback.
 * Anything else, including `development` (`vercel dev`, `vercel env pull`), is `local`.
 */
export type DeployContext = "production" | "preview" | "local";

export function deployContext(): DeployContext {
  const raw = process.env.NEXT_PUBLIC_VERCEL_ENV ?? process.env.VERCEL_ENV;
  return raw === "production" || raw === "preview" ? raw : "local";
}

/**
 * Label for the preview banner, so nobody mistakes a preview for production.
 *
 * The deploy context is a LABEL, never a permission. It used to unlock every
 * dashboard for any signed-in user so the product could be reviewed from one
 * login, which exposed the admin surface over whatever database the preview
 * pointed at. Authorization is now identical in every environment; dashboards
 * are reviewed with seeded per-role accounts.
 */
export function previewContextLabel(): string | null {
  return deployContext() === "preview" ? "Preview · not production" : null;
}
