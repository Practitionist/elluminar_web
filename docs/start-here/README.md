# Start here

Eight overviews, one per subsystem. Together they are readable in about half an hour without
the code open. Each says which parts describe `dev` today and which are decided but not landed.

## Reading order

| # | Read it to learn | Then go to |
|---|---|---|
| [01 System design](01-system-design.md) | What runs where, how a request flows, which vendors are involved | [Decision 0001](../decisions/0001-modular-monolith.md), [0002](../decisions/0002-host-on-vercel-mumbai.md) |
| [02 Data model](02-data-model.md) | The 105 models by domain, the conventions, the invariants | [Decision 0014](../decisions/0014-single-file-schema-rewrite.md) |
| [03 Tenancy and authorisation](03-tenancy-and-authorisation.md) | Who may do what, and the ownership rule every write follows | [Decision 0004](../decisions/0004-tenant-isolation.md), [0005](../decisions/0005-authorisation-policy.md) |
| [04 Commerce and ledger](04-commerce-and-ledger.md) | How money moves: checkout, fulfilment, refunds, subscriptions, ledger | [Decision 0006](../decisions/0006-payment-state-machine.md) |
| [05 Async and reliability](05-async-and-reliability.md) | Webhooks, scheduled work, what recovers a failure | [Decision 0007](../decisions/0007-postgres-as-the-queue.md) |
| [06 Security](06-security.md) | Trust boundaries, closed findings, personal data, environments | [Decision 0003](../decisions/0003-database-and-data-api.md) |
| [07 Testing](07-testing.md) | What is tested, how, and what CI runs | [Decision 0008](../decisions/0008-integration-tests-on-postgres.md) |
| [08 Chat](08-chat.md) | Who is in which chat, how that stays right, what is kept, what staff may read | [Decision 0031](../decisions/0031-chat-with-stream.md) |

## Rules for these pages

- One overview per subsystem. When a subsystem needs more than one page, it gets its own
  `docs/<subsystem>/` folder and its overview stays here.
- Cite files and functions, never line numbers. The drift check rejects a line number here.
- Numbers are stable: a new overview takes the next number.

If you are changing code rather than reading, the rules that matter are in the root
[`AGENTS.md`](../../AGENTS.md).
