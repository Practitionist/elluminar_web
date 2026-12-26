# Skills index

Claude Code loads a project skill from `.claude/skills/<name>/SKILL.md`, one level deep; the
folder name is the slash command. The `description` in each skill's front matter is what makes it
trigger. A `references/` folder holds supporting pages the skill points to; they are read on
demand and are not commands.

| Skill | Command | Covers | Use it when |
|---|---|---|---|
| [elluminar-workflow](elluminar-workflow/SKILL.md) | `/elluminar-workflow` | Resuming from the message board, issue levels, priorities and sizes, the research rule, briefing and design check, which model does what, finishing an item | Starting a session, picking or finishing an issue, asking where things stand, or before any design or product decision |
| [documentation](documentation/SKILL.md) | `/documentation` | Doc layers and readers, one type per page, front matter, today versus decided, no line numbers, stable numbering, repo versus Notion, the drift check | Writing or editing anything under `docs/`, `.claude/skills/` or `AGENTS.md` |
| [pr-comment-triage](pr-comment-triage/SKILL.md) | `/pr-comment-triage` | Classifying review comments against current code, fixing, validating without the shared database, pausing for the owner, resolving bot threads; the CodeRabbit CLI and its rate limit; merge order | Triaging review comments, running a CodeRabbit review, landing related pull requests |
| [razorpay](razorpay/SKILL.md) | `/razorpay` | Razorpay as used here: orders and checkout, signatures, webhooks, refunds, subscriptions, API quirks, go-live, debugging, the opt-in Razorpay MCP | Working on `src/lib/payments/`, the webhook, checkout, refunds or subscriptions, or before live keys |
| [billing-guardrails](billing-guardrails/SKILL.md) | `/billing-guardrails` | Vendor meters and caps for GitHub Actions, Vercel, Supabase, Upstash, Sentry, Resend and Razorpay fees; where this repo is exposed | Adding a job, endpoint, integration, workflow or vendor, or asking about cost or quota |
| [workspace-refresh](workspace-refresh/SKILL.md) | `/workspace-refresh` | Classifying branches and worktrees as merged, unmerged or local-only by pull-request state, recovery SHAs, ordered cleanup | Cleaning up branches or worktrees, or listing unfinished work |

Related agent tooling: role agents in [`.claude/agents/`](../agents/README.md); permission rules and
the Supabase SQL gate hook in `.claude/settings.json` and `.claude/hooks/supabase-sql-gate.ts`;
CodeRabbit's review rules in `.coderabbit.yaml`.
