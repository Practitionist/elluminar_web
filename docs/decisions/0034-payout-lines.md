# ADR 0034: A payout lists the entries it pays

- **Status**: Accepted on 2026-12-27 by the owner. The points under "Decided by engineering" wait for the owner.
- **Date**: 2026-12-27
- **Author**: Platform engineering
- **Related**: [Commerce and ledger](../start-here/04-commerce-and-ledger.md), [0016](0016-double-entry-ledger.md), issues #57 and #127

## Context

Staff typed the amount of a payout, up to what the balance allowed. Nothing recorded which sales it paid, so a seller could not check it, and a refund later could not be told apart from one that was already settled.

## Decision

- The system lists the sales, refunds, lost disputes and mentor fees and adds them up. Staff press "Prepare payout", see every line, pay at the bank, then enter the bank reference. There are no round amounts in advance.
- A refund between two payouts goes into the next one. Sellers are paid monthly, for sales that are 45 days old.
- A payout has one `PayoutItem` per ledger entry. The database keeps an entry in one live payout and the payout equal to its lines.

**Decided by engineering.**

- A prepared payout is a DRAFT, and an account has one at a time. A failed transfer is known before it is recorded as paid; a PAID payout is final.
- What was taken back never waits, also when its sale still does.
- A sale that was paid and is disputed later no longer holds back the seller's other earnings. If it is lost, the next payout is lower.
- A payout from before this has no lines. Its ledger entry is a minus line of the next payout.

## Rejected

- **Invent lines for old payouts.** Which sales they paid was never written down.
- **Lines per sale instead of per ledger entry.** A mentor fee and a refund that failed have no sale line of their own; every movement has an entry.

## Revisit when

Transfers are sent automatically (#57), or an entry can be paid in parts.
