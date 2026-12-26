# Security policy

## Reporting a vulnerability

Report it privately through GitHub: open the repository's **Security** tab and choose
**Report a vulnerability**. Only the maintainers can see the report.

Please do not describe a vulnerability in a public issue, pull request or discussion. If the button
is not there, open an issue that says only that you have something to report, without any detail.

Useful in a report: what an attacker can do, the steps to reproduce it, and the commit or address
you tested.

## Testing

- Use accounts and organisations that you created. Do not read, change or delete anyone else's data.
- Do not send load, spam or automated scans to a deployed site, and do not make real payments.
- A local copy with demo data is the best place to test; the `README.md` says how to run one.

## Scope

The branches `dev` and `prod` of this repository. Fixes are released from `prod`; older commits are
not maintained. A fault in a service we use (Vercel, Supabase, Razorpay, Resend, Sentry, Upstash)
goes to that company, unless the fault is in how this code uses it.

How the application is protected: [docs/start-here/06-security.md](docs/start-here/06-security.md).
