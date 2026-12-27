# ADR 0031: Chat runs on Stream, and our database decides who is in it

- **Status**: Accepted on 2026-12-27 by the owner (Stream, chat only; the two kinds of chat; no college staff). The points under "Decided by engineering" wait for the owner.
- **Date**: 2026-12-27
- **Author**: Platform engineering
- **Related**: [Chat](../start-here/08-chat.md), [Tenancy and authorisation](../start-here/03-tenancy-and-authorisation.md), [0007](0007-postgres-as-the-queue.md), [0022](0022-public-credential-and-appeals.md)

## Context

Between two reviews a student had nowhere to ask the mentor a question, and a cohort had no place of its own. Without one, people
exchange phone numbers, and then nobody can help when something goes wrong.

## Decision

- **Stream carries the messages**, and nothing else: no video, no files at first.
- **One chat for each project run and one for each cohort.** No other chats, and no person can start one.
- **Our database decides who is in it**, in one function, and the service is made to match. Its own list is never asked.
- **One interface** (`src/lib/chat/provider.ts`). Pages, rules, reports and our copy of the messages are ours, so replacing the
  service means writing one server file and one browser file again.
- **Off without keys.** No menu entry, no page, no error.
- **Staff read our copy, for an open report or complaint only**, and each time is recorded.

**Example.** A student's cohort seat is refunded. The refund revokes the access grant. The function no longer returns the student, so the
page refuses at once and the service removes them seconds later. No code about refunds mentions chat rules.

## Decided by engineering, waiting for the owner

1. **A chat is kept for 365 days after it closed**, then deleted at the service and here.
2. **After a refund or withdrawal of a project the student can still read the chat**; the mentor leaves.
3. **While an accepted appeal is marked, the chat is read only and the new mentor is not in it**, because the marking is blind.
4. **In a cohort only announcements reach students as notices and email.** The teachers hear of each student question.
5. **Messages cannot be edited**, only deleted, and our copy keeps a deleted one.
6. **When an account is erased the text of its messages is emptied in our copy too**, except while a report is open.
7. **Blocking hides, it does not stop the other person from writing.** For that there is the report.

## Rejected

- **The service's ready-made React screens.** They bring its whole model into our pages: threads, reactions, files, its own menus. Our page is a few
  hundred lines, keeps the interface real, and shows the states we need.
- **Its groups, roles and member list as the truth.** A sister product did this at first and later rebuilt it: a removal that waited for the
  person's own browser never came.
- **A queue table filled by database triggers.** It would miss nothing, but adds writes to payment transactions. Comparing everything each 15 minutes also covers
  access that ends by date, and new keys on an old database.
- **Its unread reminders for email.** They stop at 10 members, so a cohort would get none.
- **Its block and report functions.** Its block does nothing in a group chat, and its report queue lives in its own dashboard, without our record of who read what.
- **Our own chat now.** It stays the alternative. A live connection needs a long-running server or another service, which our host does not give.

## Consequences

- Names and messages of students go to a processor outside our database. The privacy page has to say so before chat is switched on.
- A shared account for production and previews would mix their webhooks and people: each environment needs its own app at the service.
- Anyone with the API secret can read every chat. It is only in the hosting settings.
- A change to grants or features reaches the service when staff press **Set up again** on `/admin/chats`.
- `stream-chat` asks for Node 22.18 or later.

## Revisit when

The number of people a month comes near the free limit, the service becomes a large cost, students need files, or it is not available when it matters.

## Sources

Looked at on 27 December 2026: India first, then abroad, then software documentation.

- India: Scaler runs a large public Discord server for its learners ([Scaler](https://www.scaler.com/discord/)). How Indian platforms let a learner write to one mentor
  was not found in public sources.
- Abroad: Upwork keeps contact and payment on its platform, with a report function ([unsolicited contact](https://support.upwork.com/hc/en-us/articles/360051800034-Unsolicited-Contact-)).
- Software, Stream's documentation: [plans and limits](https://getstream.io/chat/docs/node/plans-and-limits/),
  [channel members](https://getstream.io/chat/docs/node/channel-members/) (a chat's creator can always read it; removal and access),
  [permissions reference](https://getstream.io/chat/docs/node/permissions-reference/), [webhooks](https://getstream.io/docs/platform/webhooks/)
  (signature, five tries without a pause), [unread reminders](https://getstream.io/chat/docs/node/unread-reminders/),
  [moderation](https://getstream.io/chat/docs/node/moderation/), [Maker account](https://getstream.io/maker-account/). From version 10 the browser package is `stream-chat` and the server package is `@stream-io/node-sdk`.
- Not known: whether Stream refuses or bills people over the limit on each plan, and the current list of data regions for chat. An older
  [support page](https://support.getstream.io/hc/en-us/articles/360041490794-Where-is-Stream-hosted) names Mumbai.
