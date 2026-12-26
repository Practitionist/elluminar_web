# GitHub Actions

## Limits

Read 2026-10-17 from [GitHub Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions):
included minutes a month are 2,000 on Free and 3,000 on Pro and Team; a Linux 2-core x64 minute
costs $0.006; artifact storage is 500 MB on Free, 1 GB on Pro and 2 GB on Team; cache is 10 GB per
repository. Alerts at 90 and 100 percent of included usage exist regardless of budgets
([budgets and alerts](https://docs.github.com/en/billing/concepts/budgets-and-alerts)).

## What bites

- Included minutes exhausted with no payment method or a zero budget: usage is blocked and every
  workflow stops. The docs do not say what a $0 budget does; treat it as blocking.
- Superseded runs keep billing unless a `concurrency` group cancels them.
- A job without `timeout-minutes` can run for GitHub's default limit before it is killed.

## Exposure here

`.github/workflows/ci.yml` runs on pushes to `dev` and `prod` and on pull requests (opened,
synchronize, reopened, labeled, unlabeled). Three jobs on `ubuntu-latest`: `schema-freeze`,
`verify` (validate, audit, generate, docs check, typecheck, lint, unit tests, build) and
`integration` (a Postgres service container, migrations, integration tests). Its `concurrency`
group cancels superseded runs on the same ref. Observed in the file:

- Draft pull requests run every job; there is no draft filter.
- Adding or removing any label re-runs `verify` and `integration`, although only
  `schema-freeze` needs the label event.
- No job sets `timeout-minutes`.

## Guardrails

Organisation settings, Billing and licensing, Budgets and alerts: an Actions budget above zero
with stop-usage on. A new workflow or job needs `timeout-minutes` and a `concurrency` group, and
its pull request says which triggers it runs on.

## Monitor

```bash
gh api /organizations/Practitionist/settings/billing/usage --jq '.usageItems[] | select((.product|ascii_downcase)=="actions") | {sku, quantity, netAmount}'
gh run list --limit 50 --json workflowName,conclusion,createdAt,updatedAt
```

If the billing endpoint answers 404 for your token, use Settings, Billing and licensing, Usage in
the web console.
