---
name: documentation
description: How this repo's documentation is layered and written. Covers the layers and their readers (start-here overviews, subsystem docs, decision records, code comments, agent-facing files), one type per page, front matter, labelling today versus decided-not-landed, citing files and functions but never line numbers, stable numbering, the repo-versus-Notion split, and the drift check to run before a docs PR. Use when the user says "write the docs", "update the docs", "document this", "explain this subsystem", "start-here", "ADR", "decision record", "runbook", "docs are stale", or when editing anything under docs/, .claude/skills/ or AGENTS.md.
---

# Documentation

Docs here serve two readers. A human needs to understand the system from the docs alone, without
the code open beside them. An agent needs terse rules, because it reads the code anyway. Adapted
from the sibling `familiarise_web` repository; where the two differ, this file says so.

## 1. Layers

| Layer | Reader | What belongs there |
|---|---|---|
| `docs/start-here/` | Anyone; about half an hour, no code | One overview per subsystem: the picture, the rules in plain English, what is true today and what is decided |
| `docs/<subsystem>/` | An engineer changing that area | State machines, rule tables, failure modes, runbooks. Created only when one overview is no longer enough |
| `docs/decisions/` | Anyone asking "why" | One numbered record per decision, with what was rejected |
| Code comments | Whoever edits that line | Only the local rule or a non-obvious constraint |
| `AGENTS.md`, `docs/AGENTS.md`, `.claude/skills/` | Agents | Do and do-not rules, where things live, how to verify. No narrative |

Put material in exactly one layer and link to it from the others. Never copy it.

### 1.1 One type per page

Every human-facing page declares one [Diátaxis](https://diataxis.fr/) type in its front matter
and holds only that kind of content:

| `type` | Answers | Here |
|---|---|---|
| `explanation` | Why is it built this way? | Start-here overviews, product direction |
| `reference` | What exactly are the rules? | Data model, requirements, state and permission tables |
| `how-to` | How do I do or fix X? | Runbooks |
| `tutorial` | Show me one flow end to end | Worked examples |

## 2. Rules

1. **Front matter on every page** under `docs/` except `README.md`, `AGENTS.md`, `CLAUDE.md` and
   decision records:

   ```
   ---
   title: Commerce and ledger
   type: explanation
   status: partial
   last-reviewed: 2026-11-11
   ---
   ```

   `status` is one of `live` (matches `dev`), `partial` (some of it is decided but not landed),
   `planned`, `superseded` (then add `superseded-by:`).
2. **Today versus decided.** Behaviour that is not on `dev` is under a "Decided" heading or
   marked "Decided, not yet landed" / "(planned)". Never describe it in the present tense. When
   a pull request lands a decision, the same pull request moves the text to "today".
3. **Name the enforcer.** A rule without the thing that enforces it (a constraint, a guard, a
   lint rule, a test) is a wish. Say which it is, or say that nothing enforces it yet.
4. **Cite files and functions, not line numbers.** The drift check rejects line numbers in
   `docs/start-here/`.
5. **Verify in code, never from memory.** Open the code for every behavioural claim. If a claim
   comes from an issue or another document and was not re-checked, say so in the page.
6. **Decision records** use this header, then Context / Decision / Rejected / Consequences /
   Revisit when:

   ```
   - **Status**: Accepted on 2026-11-11 by the owner. Not yet landed; <which pull request>.
   - **Date**: 2026-11-11
   - **Author**: Platform engineering
   - **Related**: [Commerce and ledger](../start-here/04-commerce-and-ledger.md), issue old#90
   ```

   A superseded record stays and reads `- **Status**: Superseded by [NNNN](<NNNN-slug>.md).`
7. **Numbers never move.** Pages are `NN-kebab-case.md`, decisions `NNNN-slug.md`. New ones take
   the next number; nothing is renumbered. (Familiarise renumbers to stay contiguous; this repo
   does not, because issues, code comments and Notion cite documents by number.)
8. **No top-level folder for one document, no binary documents** (`.docx`, `.pdf`, `.pptx`).
9. **Planned work lives in GitHub issues**, not in roadmap files under `docs/`.

## 3. Repo versus Notion

Decide where each fact lives before writing it. The tests and the topic table are in the root
`README.md`, section "Repo versus Notion".

1. **Repo test.** If an engineer or agent needs the fact to build, change or verify the system,
   write it in the repo.
2. **Notion test.** If a competitor would gain from reading it, or the owner can change it
   without a code change, keep it in Notion (the owner's "Elluminar" workspace) and write only a
   pointer.
3. **Split the fact when both apply.** Document the mechanism and the field that holds the value;
   leave the value to Notion. Example: the repo says "the platform keeps `Tenant.commissionBps`
   of the taxable amount"; the percentage is "value kept in Notion (Elluminar / Business Model &
   Pricing)".
4. **Pointer form:** `value kept in Notion (Elluminar / <page>)`. Name the page; never its outline
   number, never a URL. Never paste a Notion page into a doc.
5. **Without Notion access**, if you cannot tell which side a number belongs to, write the
   pointer and list it in your report as unverified.
6. **Credentials go in neither.**

## 4. Before a docs pull request

1. `pnpm docs:check` passes: every backticked repo path exists, every relative link resolves, no
   line numbers in `docs/start-here/`. It is blocking in CI.
2. Every behaviour not on `dev` is labelled.
3. `docs/README.md` and `docs/start-here/README.md` list any new page.
4. No price, split percentage, competitor figure, lead name or legal identifier was added.
