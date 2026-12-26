---
name: pr-comment-triage
description: Triage every review comment on a pull request into legit / BS / already-fixed / partly-fixed / incorrectly-fixed by checking each claim against the CURRENT code, plan and apply fixes for the legit-pending ones, validate them with typecheck, lint, unit tests, the docs drift check and (for database behaviour) an integration test that CI runs, commit and push them to the pull request's branch, leave decisions to the owner, and resolve the bot review threads without replying. Also covers running the CodeRabbit CLI before a push, CodeRabbit's rate limit, and the order in which related pull requests merge. Use when the user says "triage the PR comments", "are these review comments legit", "go through the PR feedback", "address the CodeRabbit comments", "run a CodeRabbit review", or "fix the actionable review comments on PR #N".
argument-hint: "[PR number — defaults to the PR for the current branch]"
---

# PR comment triage: classify, fix, validate, push, resolve

Turn a pile of review comments into verified fixes. Verified fixes go to the pull
request's own branch; anything marked needs-decision **waits for the owner**, who approves at the
pull request (`AGENTS.md`, hard rule 4). Bot threads are **resolved without replying**.

Resolve the target pull request from `$ARGUMENTS`; if empty, use the one for the current branch
(`gh pr view --json number --jq .number`).

## Guardrails

- **Verdicts come from the current code.** Open the file a comment points at as it is now and
  locate the code by its surroundings; line numbers in older comments drift.
- **Never touch the shared database.** Production, staging and every preview share one Supabase
  database. Validation never writes to it, never runs the dev server, the build or Playwright,
  and never runs the integration tests locally (they need a throwaway local Postgres and refuse
  any other host). Database behaviour is proven by an integration test that CI runs.
- **Money semantics are not changed in triage.** A comment that would change an amount, a
  status transition, an idempotency key, how an order or refund is looked up, or what the
  sweeper re-drives is **needs-decision** unless the owner has decided it. Money code is
  `src/lib/commerce/`, `src/lib/payments/`, `src/actions/checkout.ts`,
  `src/actions/refunds.ts`, `src/actions/subscribe.ts` and `src/actions/license.ts`.
- **No schema change in triage.** Anything under `prisma/` needs the `schema-approved` label and
  is additive only. Report it as needs-decision instead.
- **Pause before commit or push.** Show the diff and the evidence, then wait.
- **Resolve, don't reply.** Resolve handled bot threads through GraphQL after the push, with no
  reply comment.

## Step 0: review locally before pushing (CodeRabbit CLI, optional)

The CLI is `coderabbit` (check `coderabbit --help`; flags change between versions). Run it from
the branch's worktree with this repo's rules as context:

```bash
coderabbit auth status
coderabbit review --uncommitted --agent -c .coderabbit.yaml AGENTS.md > /tmp/cr-local.log 2>&1
# committed work on the branch:
coderabbit review --committed --base origin/dev --agent -c .coderabbit.yaml AGENTS.md
# a later round, only what changed since the last reviewed commit:
coderabbit review --base-commit <last-reviewed-sha> --agent -c .coderabbit.yaml AGENTS.md
```

Add `--include-untracked` when new files should be reviewed. `--agent` findings are claims, not
commands: classify each with Step 2. A run that was rate-limited, interrupted or failed is
incomplete, not clean; a completed run can have zero findings.

**Rate limit.** CodeRabbit limits reviews per developer over a rolling hour, for pull-request
reviews and CLI reviews separately. The sibling Familiarise repository recorded five an hour on
its plan; that figure is not verified here. Ask on the pull request with
`@coderabbitai rate limit` (it starts no review), and check `coderabbit usage` for the CLI.
Batch fixes before asking for another review. Do not pass `--use-credits` without the owner's
say-so: it bills overage.

**Pull-request reviews** follow `.coderabbit.yaml`: drafts are skipped, a pull request into
`dev` is reviewed once automatically, later pushes are not re-reviewed. Ask for more with
`@coderabbitai review` (the new commits) or `@coderabbitai full review`. A release pull request
into `prod` is not auto-reviewed; request it by hand. A green or "skipping" CodeRabbit check
does not prove a review ran: confirm a review exists for the head commit.

## Step 1: fetch every comment

```bash
PR=<number>; REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner)
# inline (file/line) review comments
gh api "repos/$REPO/pulls/$PR/comments" --paginate -q '.[] | "FILE \(.path):\(.line // .original_line)\nID \(.id)\n\(.body)\n---"'
# review bodies: CodeRabbit puts "Outside diff range" and "Nitpick" comments here, not in threads
gh api "repos/$REPO/pulls/$PR/reviews" --paginate -q '.[] | "[\(.user.login)/\(.state)]\n\(.body)\n---"'
# conversation comments (walkthroughs, skip notices, deploy-preview links)
gh pr view "$PR" --json comments -q '.comments[] | "[\(.author.login)] \(.body)"'
```

Triage the outside-diff and nitpick items from the review bodies too, every round, even when
every thread is resolved.

## Step 2: classify each comment

| Verdict | Meaning | How to decide |
|---|---|---|
| **legit-pending** | A real issue, not yet addressed | The current code still has the problem |
| **BS** | Wrong, irrelevant or boilerplate | The claim is false, or it is a skip notice, or it contradicts a deliberate design (cite the rule in `AGENTS.md` or the doc) |
| **already-fixed** | Real, and the branch already fixes it | The code no longer has the problem |
| **partly-fixed** | Addressed in part | List which points remain |
| **incorrectly-fixed** | An attempt exists but is wrong | The change does not resolve it or adds a bug |

When two reviewers give contradictory suggestions, prefer a third option that satisfies both
over picking one. Output a table: `#`, file and line, reviewer, one-line summary, verdict, and a
one-line justification from the current code.

## Step 3: plan the fixes

List only legit-pending and incorrectly-fixed items: the file, the concrete fix, and whether it
is code, test or doc. Keep the other rows with their justification so the owner sees they were
considered. Mark needs-decision anything covered by the money and schema guardrails, or where
the correct behaviour is genuinely ambiguous; describe both readings and change nothing.

## Step 4: apply the fixes

Match the surrounding code and the correctness rules in `AGENTS.md` (ownership predicate in the
same statement, compare-and-swap transitions with a row-count check, no caller-supplied order
ids, network calls outside transactions, integer paise). Each fix gets a test that fails without
it: a unit test in `tests/unit/` for pure logic, an integration test in `tests/integration/` for
anything that depends on SQL, constraints or row locks. For a doc edit, follow
`.claude/skills/documentation/SKILL.md`.

## Step 5: validate

```bash
pnpm typecheck && pnpm lint && pnpm test
pnpm docs:check
```

- Unit tests give before and after evidence locally: show the new test failing on the old code
  and passing on the fix.
- Integration tests run only in CI's `integration` job (`.github/workflows/ci.yml`: a Postgres 17
  service container with the Supabase API roles, `pnpm db:deploy`, a drift check, then
  `pnpm test:integration`). They are unverified until
  that job passes on the pushed commit; say so in the report. The harness and what it mocks are
  described in `docs/start-here/07-testing.md`.
- UI changes are checked after the push on the pull request's deploy preview with the
  chrome-devtools MCP (the `qa-preview` agent), never on a local server.

## Step 6: report to the owner

Present the triage table, the fixes, the before and after evidence, the needs-decision
items, and the check results (typecheck, lint, unit tests, docs drift; integration pending CI).
Leave needs-decision items unchanged until the owner answers. Never merge.

## Step 7: commit and push

Commit on the pull request's own branch with a message that names the pull request or issue
(`Part of #N`; `Fixes #N` only when it truly closes it), then push. Watch the CI run for the
pushed commit (`gh pr checks <n>`) and report the `verify` and `integration` results.

## Step 8: resolve the bot threads (background agent, no replies)

After the push, resolve every handled thread without posting a reply. Pass the node id as a
GraphQL variable (interpolating it into the query string breaks the query) and pause about a
second between mutations to stay under GitHub's secondary rate limit:

```bash
gh api graphql -F owner='{owner}' -F repo='{repo}' -F pr="$PR" -f query='
  query($owner: String!, $repo: String!, $pr: Int!) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $pr) { reviewThreads(first: 100) { nodes { id isResolved } } }
    }
  }' --jq '.data.repository.pullRequest.reviewThreads.nodes[] | select(.isResolved==false) | .id'
gh api graphql -f query='mutation($id: ID!){ resolveReviewThread(input:{threadId:$id}){ thread { isResolved } } }' -F id="$THREAD_ID"
```

Resolve only threads that were fixed, already fixed, or dismissed with a justification. Leave
needs-decision threads open so they stay visible.

## Recording rounds

On a pull request reviewed in several rounds, keep a "Review rounds" section in its body with one
table per round: `#`, source, file, finding, verdict (FIX with the commit, DISMISS with the
reason, NEEDS-DECISION), reasoning. GitHub caps a body at 65,536 characters; past that, move the
tables into one comment and link it.

## Merge order

Merging is the owner's call; an agent merges only when asked. Pull requests are never stacked:
each branches from a fresh `dev`. When several open pull requests touch the same files, merge
them in the order the owner or the tracking issue gives, and before merging a later one bring it
up to date with `dev` and wait for its CI to pass again. Releases merge `dev` into `prod` by a
pull request, which CodeRabbit reviews only on request.

## One-shot driver

When asked to run the whole flow, do every step without stopping. Leave needs-decision threads
open and list them for the owner.
