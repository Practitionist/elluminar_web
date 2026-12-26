# ADR 0012: Credentials: hosted verification page first

- **Status**: Accepted on 2026-11-11 by the owner.
- **Date**: 2026-11-11
- **Author**: Platform engineering
- **Related**: [Product direction](../product/01-product-direction.md)

## Context

A passed project or course issues a `Credential` with a public verification page. Standards
exist for portable credentials (Open Badges 3.0 on W3C Verifiable Credentials) and India has
DigiLocker and the Academic Bank of Credits. The product treats the credential as a reason to
pay more for a programme, not as the product itself.

## Decision

Keep the hosted verification page as the credential. Add a "share to LinkedIn" link when the
frontend pass reaches it. Plan an Open Badges 3.0 export as a later, additive feature.

## Rejected

- **Blockchain anchoring.** No buyer has asked; adds cost and operations.
- **Open Badges 3.0 now.** Signing keys, issuer profile and revocation are real work with no
  customer pulling for them yet.

## Consequences

- Verification depends on Elluminar's site being up.
- University credit integration (Academic Bank of Credits) is not addressed.

## Revisit when

A university or employer partner requires a portable credential format.
