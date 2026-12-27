---
name: elluminar-workflow
description: How work is run in this repository. Resuming after a break or a context compaction, choosing the next issue, priorities and sizes, linking issues and pull requests, updating the message board, which agent and model to use, briefing the owner, and the research rule for system-design and product decisions. Use at the start of any session, when picking up or finishing an issue, when asked "where are we", "what's next", "continue", "resume" or "checklist", and before proposing any architecture, vendor, pricing-model or product-direction choice.
---

# How work is run here

GitHub issues are the memory of this project. A chat can be compacted or lost; the board cannot.

## Resume

1. Read [issue #1](https://github.com/Practitionist/elluminar_web/issues/1), the message board:
   status, order, decisions, "Waiting for the owner".
2. Read the issue you will work on, and the issues it depends on.
3. Check that the code agrees with the issue. Code wins; correct the issue if it is out of date.

## Issues

- **Two levels:** the message board and the issues it lists. #123 and #122 give the order of the work for students and for
  organizations. There is no tracker per area; the labels say the area.
- **One issue is one pull request**, unless the issue names its steps. Split anything else.
- **Every issue has** one priority, one size and at least one area label:

| Priority | Means | Size | Means |
|---|---|---|---|
| `P0` | Before the repository goes public | `size: XS` | A few lines |
| `P1` | Before the first paying learner | `size: S` | One small pull request |
| `P2` | After a successful pilot | `size: M` | One normal pull request |
| `P3` | Later | `size: L` / `size: XL` | A large pull request or two / very large |

- **Order comes from dependencies, not from the list.** Parts that several areas share go first:
  sign-in, invoices, reminders, meeting links.
- **Start only what the owner has released.** The board says what that is.
- Old issue numbers are written `old#N`; they belong to a private archive.
- Issues and pull requests are public. Prices, splits, mentor rates, names and leads go to
  Notion. An unfixed security hole is told to the owner directly, never written in an issue.

## Research before deciding

For every choice of system design, vendor, business model or product direction:

1. **Indian market first:** what Indian competitors and buyers do, Indian prices, Indian law.
2. **Then foreign markets:** what the established products do and why.
3. **Then the official documentation** of the software involved, in the version installed here.
4. Check that each source is current. Mark what is a vendor's own claim and what could not be
   confirmed. Never fill a gap with a guess.
5. Give the owner the question, two to four options with their trade-offs, one recommendation
   and what would change it. Explain unfamiliar terms with a small example.
6. Record the outcome. Technical decisions go in `docs/decisions/` with their sources; business
   decisions go in Notion (Elluminar / Decision Log), with a pointer on the board.

Skip the research for a choice that is easily reversed and invisible to users.

## Build a subsystem

1. **Briefing:** one page in plain language: what it is, how it earns, how others do it, options.
2. **Design check:** compare the design documents with the code. High-level design says how the
   parts fit; low-level design says tables, states and rules. Conclude *keep*, *patch* or
   *rewrite*. The owner approves before code is written.
3. **Build:** one agent, one worktree, one branch from a fresh `dev`. At most three builders at
   once, on files that do not overlap.
4. **Review:** an agent that did not write the change checks the code. The orchestrating session
   traces every serious finding itself before accepting it.
5. **Finish:** see below.

| Work | Model and effort |
|---|---|
| Issues, documents, configuration, mechanical edits | Sonnet, low or medium |
| Screens and features without money or access rules | Sonnet, medium |
| Data model, money, sign-in, tenancy, mentoring flow | Opus, high |
| Independent audits of those four | Opus, high |

Role agents are listed in [`.claude/agents/README.md`](../../agents/README.md).

## Finish an item

1. The pull request says `Closes #N`, what changed, how to try it and what could go wrong.
   Money, auth and `prisma/` changes open with a plain-English walkthrough.
2. The orchestrating session squash-merges into `dev` (never the agent that built it) when all
   of these hold on the live head. A red check is never merged past.
   - It has read the diff and checked the claims against the code, not against the report.
   - `verify`, `integration`, `secret-scan` and `schema-freeze` are green.
   - No review thread is open, and the review summaries have been read.
   - The screenshot comment has been looked at, when a screen changed.
   - Nothing in it decides a price, refund rule, access rule or legal wording that the owner has
     not decided. If it does, ask first, in plain words.

   A finding blocks the merge if it could lose money, lose or expose data, or let the wrong
   person in. Anything else becomes an issue.
3. Update the issue and issue #1: status, next item, new decisions, anything waiting for
   the owner. Leave enough for a session that knows nothing to continue.
4. Show the owner the checklist by area when a stage ends.

**Stacked pull requests.** Open the child against `dev` and start it with "Merge #N first". After
the parent is squashed, merge `dev` into the child using the parent's last head as the common
ancestor. The chain stops at the first failure; never run the rest by hand:

```bash
git fetch origin dev &&
  git merge-base --is-ancestor "$PARENT_HEAD" HEAD &&
  TREE=$(git merge-tree --write-tree --merge-base="$PARENT_HEAD" HEAD origin/dev) &&
  COMMIT=$(git commit-tree "$TREE" -p HEAD -p origin/dev -m "chore: bring in dev after the parent was squashed") &&
  git merge --ff-only "$COMMIT"
```

**Releases** (`dev` to `prod`) start when `dev` is green with no open P0. The pull request names
every migration it carries. The owner gives the go-ahead for that release alone.
