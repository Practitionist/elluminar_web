# Working in this repo

Guidance for coding agents and new contributors. `CLAUDE.md` only imports this file. The full documentation index is
[`docs/README.md`](docs/README.md).

**Start here:** read [issue #1](https://github.com/Practitionist/elluminar_web/issues/1), the message
board, then `.claude/skills/elluminar-workflow/SKILL.md`, which says how work is chosen, sized,
researched, built and recorded. Update the board when you finish.

## Hard rules

1. **Branches.** There is no `main`. Pull requests target `dev`; releases merge `dev` → `prod`.
   One pull request per concern, branched from a fresh `dev`. Avoid stacking; when a pull request
   must build on an open one, say "Merge #N first" and follow the steps in the
   `elluminar-workflow` skill.
2. **Every schema change is a new migration folder** in the same pull request as the code. A
   migration already on `dev` is never edited: CI fails, unless the pull request carries the
   `schema-approved` label, which is only for correcting `0_init` before any hosted database
   exists. Merging a migration applies nothing: the owner approves each run against a hosted
   database ([ADR 0020](docs/decisions/0020-merge-and-migration-rules.md)). From the first real
   customer data, changes are additive only.
3. **No heavy local processes.** An agent never starts `pnpm build`, `pnpm dev` or Playwright:
   they exhaust the owner's machine. An agent runs only `pnpm typecheck && pnpm lint && pnpm test`;
   CI runs the build and the integration tests. If a check needs a running app, ask the person
   to start it. A person setting up their own machine may run `pnpm dev` as in the README.
4. **Who merges.** The agent that built a change never merges it. The orchestrating session
   squash-merges into `dev` once it has read the diff, every CI check is green, no review thread
   is open, and screenshots are on the pull request if a screen changed. A question about prices,
   refunds, access or legal wording that the owner has not decided goes to the owner first.
   Nobody pushes to `dev` or `prod` directly, and a release to `prod` needs the owner's go-ahead
   each time. A pull request that touches money, auth or `prisma/` opens with a plain-English
   walkthrough: what changes, how to try it, what could go wrong.
5. **Nothing confidential in git.** Prices, margins, revenue splits, competitor financials, lead
   or customer names and legal identifiers live in the owner's Notion workspace ("Elluminar"),
   not here. Write a pointer instead, naming the page without its outline number:
   `value kept in Notion (Elluminar / Business Model & Pricing)`. The two tests and the topic
   table are in the root `README.md`, section "Repo versus Notion". Credentials go in neither.

6. **Research before deciding.** A system-design, vendor or product choice is researched in this
   order: Indian market, foreign markets, official software documentation. Decision records cite
   their sources (`.claude/skills/elluminar-workflow/SKILL.md`).

## Correctness rules for code

These exist because each one was violated at least once. See
[`docs/start-here/03-tenancy-and-authorisation.md`](docs/start-here/03-tenancy-and-authorisation.md)
and [`docs/start-here/04-commerce-and-ledger.md`](docs/start-here/04-commerce-and-ledger.md).

- **Every id that arrives from a caller must be proven to belong to the caller's scope in the
  same statement that uses it.** Put the ownership predicate in the `where`, for example
  `where: { id: sectionId, organizationId }`, and check that exactly one row changed.
  Checking the parent and then writing the child by bare `id` is not enough.
- **Never fulfil from a caller-supplied order or subscription id.** Resolve the order from the
  payment row matched by a provider reference whose signature you verified, and confirm the
  amount with the provider.
- **State changes are compare-and-swap.** Write `updateMany({ where: { id, status: EXPECTED } })`
  and require `count === 1`. Do not read a status and then write unconditionally.
- **Network calls stay outside database transactions**, carry an idempotency key, and have a
  defined failure state.
- **Money is integer minor units** (`BigInt` paise) and basis points. Never pass rupees through
  a float.
- **Server actions are endpoints.** Everything exported from a `"use server"` file is callable
  by anyone. Export only actions built with the clients in `src/lib/safe-action.ts`; keep
  helpers in `src/lib/`.
- **Guard pages as well as layouts.** A layout guard does not protect a page on its own.
- **Vendor types stay inside their module**: `src/lib/payments`, `src/lib/video`, `src/lib/chat`.

## Where things are

| Path | Contents |
|---|---|
| `src/app/` | Routes, grouped by surface: `(marketing)`, `(auth)`, `(learn)`, `(studio)`, `(org)`, `(mentor)`, `(admin)`, `(storefront)`, `api/` |
| `src/actions/` | Server actions (`next-safe-action`) |
| `src/lib/` | Domain modules: `auth`, `commerce`, `payments`, `enterprise`, `learning`, `credentials`, `video`, `chat`, `notices`, `browser-messages`, `reviews`, `interests`, `portfolio`, `numbers`, `privacy`, `email`, `storage` |
| `prisma/schema.prisma` | The schema, one file (120 models); the baseline migration is `prisma/migrations/0_init/migration.sql` |
| `tests/unit/` | Vitest unit tests |
| `docs/` | `start-here/` overviews, `decisions/`, `product/`, `deployment/`; rules in `docs/AGENTS.md` |
| `src/lib/commerce/`, `src/lib/payments/`, `prisma/` | Each has its own `AGENTS.md` with the rules for that directory |
| `.claude/` | Agent tooling: skills (index in `.claude/skills/README.md`), role agents (`.claude/agents/README.md`), and `.claude/settings.json`, which denies the commands above and gates Supabase SQL through `.claude/hooks/supabase-sql-gate.ts` |
| `.coderabbit.yaml` | CodeRabbit review settings and per-path review rules |
