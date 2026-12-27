# Elluminar documentation

## What belongs in this directory

`docs/` is the engineer's working set. Something belongs here when an engineer or an agent needs
it to build, verify or operate the system. Four kinds of thing qualify, and they have different
shelf lives:

- **Reference**: how the system works now. Follows the code; gets rewritten.
- **Decisions**: why it works that way. Numbered, and never deleted or renumbered.
- **Runbooks**: what to do to deploy it or when it breaks. Time-sensitive; check the date.
- **Research**: what we learned before choosing. Has an expiry; re-verify.

The kind is the `type` in each page's front matter, not its folder. Folders are topics.

Confidential business material is not a developer's working set and does not live here: prices,
revenue splits, unit economics, competitor analysis, leads, legal identifiers and account
registers are kept in the owner's Notion workspace ("Elluminar"). The rule and its two tests are
in the root [`README.md`](../README.md), section "Repo versus Notion". Rules for writing a page:
[`AGENTS.md`](AGENTS.md).

**Do not add a top-level folder for a single document.** A folder is a topic with several
documents. A subsystem gets its own folder when its overview in `start-here/` is no longer
enough; the overview stays.

## Naming

- Pages: `NN-kebab-case.md`. `README.md` is the only uppercase name.
- Decisions: `NNNN-slug.md`.
- New files take the next number. Nothing is ever renumbered.
- No binary documents (`.docx`, `.pdf`, `.pptx`).

## Start here

One overview per subsystem. Read in order; [the reading guide](start-here/README.md) says what
each is for.

| Document | Covers |
|---|---|
| [01 System design](start-here/01-system-design.md) | Components, request flow, layering, environments |
| [02 Data model](start-here/02-data-model.md) | The models by domain, conventions, the ledger, the invariants and what enforces them |
| [03 Tenancy and authorisation](start-here/03-tenancy-and-authorisation.md) | Tenants, roles, guards, the ownership rule |
| [04 Commerce and ledger](start-here/04-commerce-and-ledger.md) | Checkout, fulfilment, refunds, subscriptions, ledger, invoices |
| [05 Async and reliability](start-here/05-async-and-reliability.md) | Webhooks, scheduled work, failure handling |
| [06 Security](start-here/06-security.md) | Trust boundaries, what leaves the application, closed findings, personal data, environments |
| [07 Testing](start-here/07-testing.md) | What is tested, the integration harness, CI |
| [08 Chat](start-here/08-chat.md) | Who is in which chat, the chat service, our copy, reports |

## Decisions

[Decision records](decisions/README.md): one short record per decision, with what was rejected
and why. Business decisions are kept in Notion (Elluminar / Decision Log).

## Product

| Document | Covers |
|---|---|
| [01 Product direction](product/01-product-direction.md) | What Elluminar is, the dual-engine model, horizons and gates, the boundary with Familiarise |
| [02 Requirements](product/02-requirements.md) | Actors, functional and non-functional requirements by horizon |
| [03 Dark-pattern self-check](product/03-dark-pattern-self-check.md) | The 13 listed patterns, what our screens do, and the evidence |
| [04 Blog articles](product/04-blog.md) | How an article is written and published |
| [05 Numbers](product/05-numbers.md) | What we count for the owner and for studios, what each number means, and who is left out |
| [Legal wording to review](product/legal-wording-review.md) | Every changed sentence of the legal pages, old and new, for the owner and the lawyer |

## Deployment

| Document | Covers |
|---|---|
| [01 Deployment runbook](deployment/01-deployment-runbook.md) | Provisioning each vendor, first-run bootstrap, verification checklist |

## Elsewhere

- **GitHub issues** hold the backlog and planned work. `old#N` is issue or pull
  request N of the previous, retired repository; a plain `#N` is one of this repository.
- **Notion ("Elluminar")** holds: Executive Brief, Operating Plan & Scorecard, Access & Accounts
  Register, Decision Log, Assumptions & Experiments, Business Model & Pricing, Strategy &
  Competition, Growth & Sales, Infrastructure & Vendors, Legal, Tax & Compliance, Archive.
