# Subagents in this repo

Role agents for work an orchestrating session hands off. Each file's frontmatter pins its model
and effort, so the session's own settings do not decide them. Every agent follows `AGENTS.md`;
none of them runs the build, the dev server, Playwright or the integration tests, and none
merges its own work. The orchestrating session reads and merges (`AGENTS.md`, hard rule 4).

**Money code** means `src/lib/commerce/`, `src/lib/payments/`, `src/actions/checkout.ts`,
`src/actions/refunds.ts`, `src/actions/subscribe.ts` and `src/actions/license.ts`.

## Which agent for which job

| Agent | Model | Effort | Use it for |
|---|---|---|---|
| `pr-builder` | opus | high | Building or resuming one pull request from a written spec in its own worktree. Any change to money code. Triage of review comments on a money pull request. |
| `pr-triager` | opus | medium | Review-comment triage on a pull request that does not touch money code (UI, docs, config, tenancy screens). Money-semantics threads are reported as needs-decision. |
| `sweeper` | sonnet | medium | Breadth work with some judgement: adding unit tests from a spec, regenerating a doc section from code, small config or route plumbing. |
| `mechanic` | sonnet | low | An exact, already-decided change across many files: renames, relabels, formatting, link fixes. No design decisions. |
| `documentation-writer` | sonnet | medium | Writing or updating `docs/`, `AGENTS.md` or `.claude/skills/` per `.claude/skills/documentation/SKILL.md`. Never edits code. |
| `qa-preview` | sonnet | xhigh | End-to-end QA of one pull request on its deploy preview: chrome-devtools for the browser, read-only Supabase for data, Sentry for errors. Writes a report; never edits code. |
| `razorpay-code-audit` | inherit | (session) | Read-only audit of the Razorpay integration against `.claude/skills/razorpay/SKILL.md` before a launch or after a money change. |

## Dispatch rule

1. Money code, and review triage on a money pull request, goes to `pr-builder`.
2. Other review triage goes to `pr-triager`.
3. Docs go to `documentation-writer`; mechanical sweeps to `mechanic`; small specified breadth
   work to `sweeper`.
4. Anything that needs a browser goes to `qa-preview`, one at a time.
5. Executors run on a cheaper or equal model to the session that dispatches them, and each brief
   names the worktree, the branch, the file scope and the checks to run.

## Briefing rules

- One concern per brief and per pull request, branched from a fresh `dev`. Never stack.
- Give the worktree path. Parallel agents get separate worktrees with disjoint files, and never
  use `git stash` (the stash is shared by every worktree of the repository).
- Say that the agent may commit, push its own branch and open a draft pull request; hard rule 4
  gives that approval. A brief that leaves it out means the agent stops with its changes
  uncommitted in the worktree and reports the diff.
- Include a finish clause: finish the whole brief, work through ordinary obstacles, stop only at
  a decision that belongs to the owner, and if a session limit is near, leave the worktree
  consistent and report what is done and what is not. A later agent resumes from the worktree
  (`git status`, `git diff`), never from scratch.
