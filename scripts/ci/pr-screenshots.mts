/**
 * Publishes the pictures of a "Screenshots" run to the pull request: pushes them to the orphan
 * branch `qa-screenshots` and keeps one comment up to date.
 *
 * This runs with a write token, so `.github/workflows/screenshots.yml` runs the copy on the pull
 * request's base branch, never the pull request's own. Everything read from the artifact is
 * untrusted data: file names are allowlisted, only small WebP files are copied, and every string
 * that reaches the comment is escaped. No dependencies: plain `node` runs it.
 */
import { execFileSync } from "node:child_process";
import {
  closeSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const BRANCH = "qa-screenshots";
export const MARKER = "<!-- qa-screenshots -->";
const AREAS = ["marketing", "learner", "studio", "org", "mentor", "admin"] as const;
const FILE_NAME = new RegExp(`^(desktop|mobile)--(${AREAS.join("|")})--[a-z0-9-]{1,60}\\.webp$`);
export const LIMITS = {
  files: 300,
  fileBytes: 2_000_000,
  totalBytes: 40_000_000,
  resultsBytes: 2_000_000,
  results: 400,
  /** GitHub refuses a comment over 65,536 characters. */
  comment: 60_000,
};

export type Shot = {
  area: (typeof AREAS)[number];
  name: string;
  viewport: "desktop" | "mobile";
  outcome: "ok" | "redirected" | "errored";
  status: number | null;
  route: string;
  problems: string[];
  overflowX: number;
  file: string;
};

export type Report = { shots: Shot[]; skipped: string[]; uncovered: string[] };

export const isAllowedFile = (name: string) => FILE_NAME.test(name);

const isWebp = (head: Buffer) =>
  head.toString("latin1", 0, 4) === "RIFF" && head.toString("latin1", 8, 12) === "WEBP";

/** The files of `dir` that are safe to publish: allowlisted name, regular file, real WebP, small. */
export function safeImages(dir: string, limits = LIMITS) {
  const safe: string[] = [];
  let total = 0;
  for (const name of readdirSync(dir).sort()) {
    if (safe.length >= limits.files || !isAllowedFile(name)) continue;
    const stat = lstatSync(join(dir, name));
    if (!stat.isFile() || stat.size > limits.fileBytes || total + stat.size > limits.totalBytes) {
      continue;
    }
    const head = Buffer.alloc(12);
    const fd = openSync(join(dir, name), "r");
    readSync(fd, head, 0, 12, 0);
    closeSync(fd);
    if (!isWebp(head)) continue;
    total += stat.size;
    safe.push(name);
  }
  return safe;
}

const text = (value: unknown) => (typeof value === "string" ? value.slice(0, 200) : "");
const texts = (value: unknown) => (Array.isArray(value) ? value.slice(0, 100).map(text) : []);

/** Reads `results.json`, keeping only well-formed entries. The file name is derived, not read. */
export function parseReport(json: string): Report {
  const data = JSON.parse(json) as Record<string, unknown> | null;
  const rows = Array.isArray(data?.results) ? data.results.slice(0, LIMITS.results) : [];
  const shots = new Map<string, Shot>();
  for (const row of rows as Record<string, unknown>[]) {
    const area = AREAS.find((a) => a === row?.area);
    const viewport = (["desktop", "mobile"] as const).find((v) => v === row?.viewport);
    const outcome = (["ok", "redirected", "errored"] as const).find((o) => o === row?.outcome);
    if (!area || !viewport || !outcome) continue;
    const name = text(row.name);
    const file = `${viewport}--${area}--${name}.webp`;
    if (!isAllowedFile(file)) continue;
    const pageErrors = texts(row.pageErrors);
    shots.set(file, {
      area,
      name,
      viewport,
      outcome,
      status: Number.isInteger(row.status) ? (row.status as number) : null,
      route: text(row.route),
      problems: [...texts(row.problems), ...pageErrors].slice(0, 3),
      overflowX: Number.isFinite(row.overflowX) ? Math.round(row.overflowX as number) : 0,
      file,
    });
  }
  return {
    shots: [...shots.values()],
    skipped: texts(data?.skipped),
    uncovered: texts(data?.uncovered),
  };
}

/**
 * Untrusted text for the comment. Inside `<code>` GitHub does not turn `@name` or `#1` into a
 * mention or a link, and entities stop it being read as HTML or Markdown.
 */
export function code(value: string) {
  const clean = value
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ")
    .slice(0, 160)
    .replace(/[^\p{L}\p{N} ]/gu, (c) => `&#${c.codePointAt(0)};`);
  return `<code>${clean}</code>`;
}

/** `src/app/(learn)/learn/page.tsx` to `/learn`, as `pageRoutes` in screenshots.ts names them. */
export function changedRoutes(files: string[]) {
  return new Set(
    files
      .filter((f) => /^src\/app\/(.*\/)?page\.tsx$/.test(f))
      .map((f) => {
        const segments = f.split("/").slice(2, -1);
        return `/${segments.filter((s) => !s.startsWith("(")).join("/")}`;
      }),
  );
}

const isBroken = (s: Shot) =>
  s.outcome === "errored" || (s.viewport === "mobile" && s.overflowX > 1);

export function buildComment(input: {
  report: Report;
  /** File names that were actually published. */
  images: Set<string>;
  changed: Set<string>;
  imageBase: string;
  runUrl: string;
  sha: string;
  limit?: number;
}) {
  const { report, images, changed, imageBase, runUrl, sha } = input;
  const limit = input.limit ?? LIMITS.comment;
  const { shots } = report;
  const count = (outcome: Shot["outcome"]) => shots.filter((s) => s.outcome === outcome).length;
  // The pages the script also photographs on a phone are the key pages of each area.
  const key = new Set(
    shots.filter((s) => s.viewport === "mobile").map((s) => `${s.area}/${s.name}`),
  );

  const label = (s: Shot) => `${s.area}/${s.name} (${s.viewport})`;
  const link = (s: Shot, body: string) =>
    images.has(s.file) ? `<a href="${imageBase}/${s.file}?raw=true">${body}</a>` : body;
  const picture = (s: Shot) =>
    link(
      s,
      `<img src="${imageBase}/${s.file}?raw=true" alt="${label(s)}" width="${s.viewport === "mobile" ? 140 : 320}">`,
    );
  const why = (s: Shot) =>
    [
      s.outcome === "errored" ? `errored, status ${s.status ?? "none"}` : "",
      s.viewport === "mobile" && s.overflowX > 1
        ? `${s.overflowX}px wider than the phone screen`
        : "",
      ...s.problems.map(code),
    ]
      .filter(Boolean)
      .join("; ");

  const out = [
    MARKER,
    "## Screenshots",
    `Commit ${/^[0-9a-f]{7,40}$/.test(sha) ? sha.slice(0, 7) : "unknown"}: **${count("ok")} ok, ${count("redirected")} redirected, ${count("errored")} errored**. ` +
      `[Run and full-size pictures](${runUrl}) (kept 3 days). Demo data only.`,
  ];
  let size = out.join("\n\n").length;
  let cut = false;
  /** Adds a block if it fits, leaving room for the closing note. */
  const push = (block: string) => {
    if (size + block.length + 2 > limit - 200) return void (cut = true);
    out.push(block);
    size += block.length + 2;
  };

  const broken = shots.filter(isBroken);
  if (broken.length) {
    push("### Needs a look");
    for (const s of broken) {
      push(`- ${link(s, label(s))}: ${why(s)}`);
    }
    // Pictures of the first few only, so a run where everything fails stays readable.
    const pictured = broken.filter((s) => images.has(s.file)).slice(0, 8);
    if (pictured.length) push(`<p>${pictured.map(picture).join(" ")}</p>`);
  } else {
    push("No errored page and no sideways-overflowing phone page.");
  }

  for (const area of AREAS) {
    const inArea = shots.filter((s) => s.area === area);
    if (!inArea.length) continue;
    const isShown = (s: Shot) =>
      images.has(s.file) && (changed.has(s.route) || key.has(`${s.area}/${s.name}`));
    const shown = inArea.filter(isShown);
    const rest = inArea.filter((s) => !isShown(s));
    const parts = [
      `<details><summary>${area} (pictures: ${inArea.length}), ${inArea.filter(isBroken).length} to look at</summary>`,
      ...shown.map(
        (s) =>
          `<p>${label(s)}${changed.has(s.route) ? " (page changed here)" : ""}<br>${picture(s)}</p>`,
      ),
      rest.length ? `<p>Others: ${rest.map((s) => link(s, label(s))).join(", ")}</p>` : "",
      "</details>",
    ];
    push(parts.filter(Boolean).join("\n"));
  }

  const missed = [
    ...report.skipped.map((s) => `<li>skipped ${code(s)}</li>`),
    ...report.uncovered.map((s) => `<li>not covered ${code(s)}</li>`),
  ];
  if (missed.length) {
    push(
      `<details><summary>Not photographed: ${missed.length}</summary>\n<ul>${missed.join("")}</ul>\n</details>`,
    );
  }
  if (cut) out.push("_Cut to fit GitHub's comment limit. The run has everything._");
  return out.join("\n\n");
}

// ── Everything below talks to GitHub ──────────────────────────────────

function env(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const run = (cmd: string, args: string[], cwd?: string) =>
  execFileSync(cmd, args, { cwd, encoding: "utf8", maxBuffer: 20_000_000 }).trim();

const lines = (value: string) => value.split("\n").filter(Boolean);

/**
 * Replaces this pull request's folder and drops closed ones. The branch is always one commit with
 * no parent, so it never grows. A lease plus retry covers two pull requests publishing at once.
 */
function pushImages(repo: string, pr: string, runId: string, from: string, images: string[]) {
  const open = new Set(
    lines(
      run("gh", [
        "api",
        "--paginate",
        `repos/${repo}/pulls?state=open&per_page=100`,
        "--jq",
        ".[].number",
      ]),
    ),
  );
  for (let attempt = 1; ; attempt++) {
    const dir = mkdtempSync(join(tmpdir(), "qa-"));
    const git = (...args: string[]) => run("git", args, dir);
    git("init", "-q");
    git("remote", "add", "origin", `https://github.com/${repo}.git`);
    const old = git("ls-remote", "origin", `refs/heads/${BRANCH}`).split(/\s/)[0] ?? "";
    if (old) {
      git("fetch", "-q", "--depth=1", "origin", old);
      git("read-tree", old);
      const stale = new Set(
        lines(git("ls-files"))
          .map((f) => f.split("/")[0])
          .filter((top) => /^pr-\d+$/.test(top) && (top === `pr-${pr}` || !open.has(top.slice(3)))),
      );
      for (const top of stale) git("rm", "-r", "-q", "--cached", top);
    }
    const target = join(dir, `pr-${pr}`, runId);
    mkdirSync(target, { recursive: true });
    for (const name of images) copyFileSync(join(from, name), join(target, name));
    // Vercel reads this from the pushed commit: the picture branch is never deployed.
    writeFileSync(join(dir, "vercel.json"), `{ "git": { "deploymentEnabled": false } }\n`);
    git("add", "vercel.json", `pr-${pr}`);
    git(
      "-c",
      "user.name=github-actions[bot]",
      "-c",
      "user.email=41898282+github-actions[bot]@users.noreply.github.com",
      "commit",
      "-q",
      "-m",
      "chore: pull request screenshots [skip ci]",
    );
    try {
      git(
        "push",
        "-q",
        `--force-with-lease=refs/heads/${BRANCH}:${old}`,
        "origin",
        `HEAD:refs/heads/${BRANCH}`,
      );
      return;
    } catch (error) {
      if (attempt >= 5) throw error;
    }
  }
}

function upsertComment(repo: string, pr: string, body: string) {
  const existing = lines(
    run("gh", [
      "api",
      "--paginate",
      `repos/${repo}/issues/${pr}/comments?per_page=100`,
      "--jq",
      `.[] | select(.user.login == "github-actions[bot]" and (.body | startswith("${MARKER}"))) | .id`,
    ]),
  )[0];
  const payload = join(mkdtempSync(join(tmpdir(), "qa-")), "comment.json");
  writeFileSync(payload, JSON.stringify({ body }));
  const [method, path] = existing
    ? ["PATCH", `repos/${repo}/issues/comments/${existing}`]
    : ["POST", `repos/${repo}/issues/${pr}/comments`];
  run("gh", ["api", "-X", method, path, "--input", payload]);
}

function main() {
  const repo = env("GITHUB_REPOSITORY");
  const runId = env("GITHUB_RUN_ID");
  const pr = env("PR_NUMBER");
  const sha = env("HEAD_SHA");
  const dir = env("ARTIFACT_DIR");
  if (!/^\d+$/.test(pr) || !/^\d+$/.test(runId)) throw new Error("bad pull request or run number");
  const runUrl = `https://github.com/${repo}/actions/runs/${runId}`;

  const results = join(dir, "results.json");
  const stat = existsSync(results) ? lstatSync(results) : undefined;
  if (!stat?.isFile() || stat.size > LIMITS.resultsBytes) {
    upsertComment(
      repo,
      pr,
      `${MARKER}\n## Screenshots\n\nThe [latest run](${runUrl}) produced no pictures.`,
    );
    return;
  }
  const report = parseReport(readFileSync(results, "utf8"));
  const images = safeImages(dir);
  if (images.length) pushImages(repo, pr, runId, dir, images);
  const changed = changedRoutes(
    lines(
      run("gh", [
        "api",
        "--paginate",
        `repos/${repo}/pulls/${pr}/files?per_page=100`,
        "--jq",
        ".[].filename",
      ]),
    ),
  );
  upsertComment(
    repo,
    pr,
    buildComment({
      report,
      images: new Set(images),
      changed,
      imageBase: `https://github.com/${repo}/blob/${BRANCH}/pr-${pr}/${runId}`,
      runUrl,
      sha,
    }),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
