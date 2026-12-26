/**
 * What `pnpm db:seed` may do, decided before it connects. Pure, so it is
 * unit-tested (`tests/unit/seed-guard.test.ts`).
 *
 * Two independent questions:
 *  - **Where.** A seed writes thousands of rows. Against a non-local database
 *    it runs only when `SEED_ALLOW_REMOTE_TARGET` names that exact database as
 *    `user@host:port/database`. The host alone is not enough: every Supabase
 *    project in a region shares the pooler host and is told apart only by the
 *    `postgres.<project-ref>` user. So a `.env` left pointing at the shared
 *    project, or an override exported for a different project, refuses instead
 *    of writing.
 *  - **What.** `SEED_SCOPE=reference` loads only what the application needs to
 *    run (platform settings, categories, plans, feature flags, the default
 *    certificate template, the platform organization).
 *    `SEED_SCOPE=demo` adds the demo organizations, users, courses, programmes,
 *    licences and a few orders with their ledger postings. A local database
 *    defaults to `demo`; a remote one defaults to `reference` and gets demo data
 *    only with an explicit `SEED_SCOPE=demo`. `NODE_ENV=production` forces
 *    `reference`.
 */

export type SeedScope = "reference" | "demo";

export type SeedPlan =
  | { ok: true; scope: SeedScope; host: string; target: string; remote: boolean }
  | { ok: false; reason: string };

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "host.docker.internal"]);

export function isLocalHost(host: string) {
  return LOCAL_HOSTS.has(host) || host.endsWith(".localhost");
}

/** `user@host:port/database`, the identity of the database a URL connects to (no password). */
export function seedTarget(url: URL) {
  const user = decodeURIComponent(url.username);
  const database = decodeURIComponent(url.pathname.replace(/^\//, "")) || user;
  return `${user}@${url.hostname}:${url.port || "5432"}/${database}`;
}

export function planSeed(env: {
  DIRECT_URL?: string;
  SEED_SCOPE?: string;
  SEED_ALLOW_REMOTE_TARGET?: string;
  NODE_ENV?: string;
}): SeedPlan {
  let host: string;
  let target: string;
  try {
    const url = new URL(env.DIRECT_URL ?? "");
    host = url.hostname;
    target = seedTarget(url);
  } catch {
    return { ok: false, reason: "DIRECT_URL is not set or is not a URL." };
  }
  if (!host) return { ok: false, reason: "DIRECT_URL has no host." };
  const remote = !isLocalHost(host);

  const requested = (env.SEED_SCOPE ?? (remote ? "reference" : "demo")).trim().toLowerCase();
  if (requested !== "reference" && requested !== "demo") {
    return {
      ok: false,
      reason: `SEED_SCOPE must be "reference" or "demo", not "${env.SEED_SCOPE}".`,
    };
  }
  const scope: SeedScope = env.NODE_ENV === "production" ? "reference" : requested;

  if (remote && env.SEED_ALLOW_REMOTE_TARGET?.trim() !== target) {
    return {
      ok: false,
      reason:
        `Refusing to seed ${target}: it is not a local database. ` +
        `If you mean it, set SEED_ALLOW_REMOTE_TARGET=${target} ` +
        `(reference data only unless SEED_SCOPE=demo; never demo data where real users live).`,
    };
  }
  return { ok: true, scope, host, target, remote };
}
