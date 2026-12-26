/**
 * The two decisions of `.github/workflows/db-migrate.yml`. Plain Node, no dependencies, and it never
 * connects to a database.
 *
 *   plan    which migrations are new since the last applied commit; refuses an edited or deleted one
 *   target  whether DIRECT_URL is this branch's own database
 *
 * No message contains the address, the password or a project reference: the logs are public.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Git's name for "no files at all": the base when nothing has been applied yet. */
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/** Reads `git diff --name-status --no-renames` over `prisma/migrations`. */
export function readPlan(diff: string): { pending: string[]; changed: string[] } {
  const pending: string[] = [];
  const changed: string[] = [];
  for (const line of diff.split("\n").filter(Boolean)) {
    const [status, file = ""] = line.split("\t");
    const folder = /^prisma\/migrations\/([^/]+)\/migration\.sql$/.exec(file)?.[1];
    if (status !== "A") changed.push(file);
    else if (folder) pending.push(folder);
  }
  return { pending: pending.sort(), changed };
}

/** Why `url` may not be migrated from this branch, or null when it may. */
export function targetRefusal(
  url: string | undefined,
  ownRef: string | undefined,
  otherRef: string | undefined,
): string | null {
  if (!ownRef || !/^[a-z0-9]{20}$/.test(ownRef))
    return "the project reference variable is not a Supabase project reference (20 letters and digits)";
  if (ownRef === otherRef)
    return "the practice and production variables name the same project; they must differ";
  if (!url) return "DIRECT_URL is not set on this environment";
  if (!URL.canParse(url))
    return "DIRECT_URL is not a valid address; special characters in the password must be percent-encoded";

  const { protocol, hostname, port, username, password, pathname, search } = new URL(url);
  if (!/^postgres(ql)?:$/.test(protocol)) return "DIRECT_URL is not a Postgres address";
  if (!hostname.endsWith(".pooler.supabase.com") || port !== "5432")
    return "DIRECT_URL must be Supabase's session pooler address (….pooler.supabase.com, port 5432)";
  if (username !== `postgres.${ownRef}`)
    return "DIRECT_URL belongs to another project than this environment's; check the secret on the environment";
  if (!password || password.includes("YOUR-PASSWORD")) return "DIRECT_URL has no password in it";
  if (pathname !== "/postgres") return "DIRECT_URL must name the database `postgres`";
  // Options such as `host=` can send the connection somewhere else.
  if (search) return "DIRECT_URL must not have anything after the database name";
  return null;
}

function fail(message: string): never {
  console.error(`::error title=DB migrate::${message}`);
  process.exit(1);
}

function plan() {
  const { BASE, GITHUB_EVENT_NAME, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
  const range = [BASE || EMPTY_TREE, "HEAD"];
  const diff = execFileSync(
    "git",
    ["diff", "--name-status", "--no-renames", ...range, "--", "prisma/migrations"],
    { encoding: "utf8" },
  );
  const { pending, changed } = readPlan(diff);
  if (changed.length > 0)
    fail(
      `Already applied, then edited or deleted: ${changed.join(", ")}. Restore the file and add a new migration instead.`,
    );

  // A run started by hand always goes on to the approval: it is how a replaced database is filled.
  const run = pending.length > 0 || GITHUB_EVENT_NAME === "workflow_dispatch";
  const lines = [
    pending.length > 0
      ? `Waiting to be applied (${pending.length}):`
      : "No new migration since the last applied commit.",
    ...pending.map((name) => `- \`${name}\``),
    run
      ? "\nNothing changes until the owner approves the `migrate` job."
      : "\nNo approval is needed.",
  ];
  console.log(lines.join("\n"));
  if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`);
  if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `run=${run}\n`);
}

function target() {
  const { DIRECT_URL, GITHUB_REF, REF_DEV, REF_PROD } = process.env;
  const [own, other] = GITHUB_REF === "refs/heads/prod" ? [REF_PROD, REF_DEV] : [REF_DEV, REF_PROD];
  const refusal = targetRefusal(DIRECT_URL, own, other);
  if (refusal) fail(`Nothing was changed: ${refusal}.`);
  console.log("The address belongs to this environment.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === "plan") plan();
  else if (process.argv[2] === "target") target();
  else fail("usage: db-migrate.mts plan|target");
}
