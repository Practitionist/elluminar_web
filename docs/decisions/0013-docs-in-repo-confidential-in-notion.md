# ADR 0013: Design and direction in the repository; confidential material in Notion

- **Status**: Accepted on 2026-11-11 by the owner.
- **Date**: 2026-11-11
- **Author**: Platform engineering
- **Related**: [Documentation index](../README.md), root `README.md` section "Repo versus Notion"

## Context

Business material was spread over a gitignored `temp/` folder, two Word files in `docs/` and
an unmerged pull request that mixed prices and competitor financials with system design. None
of the design documents matched the code.

## Decision

- The repository holds system design, decisions, requirements, product direction and
  runbooks, written against the code.
- The owner's Notion workspace ("Elluminar") holds prices, splits, unit economics, competitor
  financials, leads, legal identifiers, vendor contacts and the account register.
- A fact has one home. The two tests and the topic table are in the root `README.md`, section
  "Repo versus Notion"; a repo doc points across with `value kept in Notion (Elluminar / <page>)`,
  naming the page without its outline number, so renumbering Notion never breaks a pointer.
- The layout follows the sibling Familiarise repository: `AGENTS.md` is the canonical agent file
  and `CLAUDE.md` only imports it; `docs/start-here/` holds one overview per subsystem;
  `docs/decisions/` holds every decision record; pages carry front matter; a CI check keeps cited
  paths and links valid.
- Two deliberate differences from Familiarise: document numbers are never renumbered, and product
  direction (horizons and exit gates) stays in the repository because it decides what is built.
- No binary documents and no secrets are stored in the repository.

## Rejected

- **Everything in the repository.** The repository will be shared with contractors and
  reviewers who should not see pricing or leads.
- **Everything in Notion.** Design documents drift when they are not reviewed with the code.

## Consequences

- A document that needs a number from Notion says where to find it instead of quoting it.
- Two places to keep current.

## Revisit when

The team grows and needs access control finer than "repository or Notion".
