# Razorpay go-live

Moving from test keys (`rzp_test_…`) to live keys (`rzp_live_…`). Live money moves only with the
owner's explicit approval; nothing here authorises a real charge or refund.

## What test mode does not show

- **Ids are per mode.** Orders, payments, plans, subscriptions and customers created with test
  keys do not exist for live keys; looking one up answers 400 `BAD_REQUEST_ERROR`.
- Real UPI apps, late captures after the buyer closes the tab, and in-app retries.
- Settlements, real fees and the GST on them.
- Refunds that downgrade speed or fail at the bank after being accepted.
- Chargebacks and disputes.
- Real subscription mandates and their debit timing.

## Traps specific to this repo

1. **Cached plan ids.** `subscribeToPlan` (`src/actions/subscribe.ts`) stores each Razorpay plan
   id in `SubscriptionPlan.providerRefs` under a key with no mode in it. Plan ids created during
   testing are test-mode ids, and production, staging and previews share one database. After the
   switch to live keys those ids do not exist and subscribing fails until they are cleared or the
   key includes the mode. This needs a decision before go-live.
2. **Shared database.** Test-mode orders and payments sit in the same tables as live ones.
   Reconciliation and reports must be able to tell them apart (the provider order id carries no
   mode marker in our rows).
3. **Legal entity.** Live keys need the real legal entity details in `src/lib/brand.ts` (issue
   old#37); invoices lack GST fields (issue old#46).
4. **Expired orders still fulfil.** A capture on an EXPIRED order is honoured, so never delete
   unpaid orders or payments sooner than Razorpay can still deliver a capture (its retries run for
   24 hours).

## Checklist

1. Create the live webhook in the live-mode dashboard, `https://<site>/api/webhooks/razorpay`,
   with the event list from
   [the deployment runbook](../../../../docs/deployment/01-deployment-runbook.md), section 2, and a
   monitored alert email. Set its secret as `RAZORPAY_WEBHOOK_SECRET` for production only.
2. Set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and `NEXT_PUBLIC_RAZORPAY_KEY_ID` to live values in
   production only; previews and staging keep test keys.
3. Confirm Subscriptions are enabled on the live account.
4. Resolve trap 1.
5. With the owner's approval, run ₹1 live tests: a checkout (enrolment, ledger rows, invoice
   number), a refund of it (status, credit note, ledger reversal), and a subscription with a real
   mandate, then cancel it. Check the dashboard shows 2xx for each webhook delivery.

## Test mode

Use Razorpay's own [test cards](https://razorpay.com/docs/payments/payments/test-card-details/),
never another gateway's test numbers. In test mode only UPI collect works, with
`success@razorpay` and `failure@razorpay`; UPI intent and QR need live mode. Use a non-repeating
phone number such as `9876543210`.
