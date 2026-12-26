# src/lib/payments

The payment provider boundary. The root `AGENTS.md` applies; vendor facts are in
`.claude/skills/razorpay/SKILL.md`.

1. Razorpay types and the `razorpay` SDK stay inside this directory. Callers use
   `getPaymentProvider()` and the `PaymentProvider` interface in `provider.ts`.
2. Our rows are the source of truth; the provider's order record is the only trusted answer to
   "was it paid, and how much" (`fetchOrder`).
3. Signatures: the webhook is HMAC-SHA256 of the raw body with `RAZORPAY_WEBHOOK_SECRET`; checkout
   and subscription signatures use `RAZORPAY_KEY_SECRET`. Compare in constant time with a
   byte-length check.
4. Every outbound write carries an idempotency key. Refunds go over plain HTTPS with
   `X-Refund-Idempotency`, because the SDK drops that header.
5. Throw `ProviderRejectedError` only for a definite refusal. A timeout (`ProviderTimeoutError`),
   5xx, 429 or a "still in progress" 409 is an unknown outcome and must not be reported as a
   refusal. Wrap every SDK call in `withProviderTimeout`.
6. Amounts cross the boundary as `BigInt` paise and become a number only in the request body.
