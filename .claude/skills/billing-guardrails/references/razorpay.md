# Razorpay (fees as a cost line)

Razorpay has no quota to exhaust; it charges a fee on every captured payment, so model it as unit
cost, not capacity. The fee schedule is account-specific and is not in the repo: read it in the
Razorpay dashboard and do not hard-code a percentage. Commercial terms are kept in Notion
(Elluminar / Business Model & Pricing).

- Fees apply to successful captures, with GST on the fee.
- A refund generally does not return the original fee (INFERRED from Razorpay's policy pages;
  confirm in the dashboard), so every refund is a net cost. A refund-policy change changes margin.
- Subscriptions use Razorpay Subscriptions (`src/lib/payments/razorpay.ts`), so each recurring
  charge is a capture with its own fee.

Monitor with the opt-in Razorpay MCP (`.mcp.razorpay.example.json`, test-mode key only):
`fetch_all_settlements`, `fetch_settlement_recon_details` (fee and tax per settlement),
`fetch_all_refunds`. The ledger is the source of truth for money; see the `razorpay` skill.
