---
title: Chat
type: explanation
status: partial
last-reviewed: 2026-12-27
---

# Chat

**Status:** the code is on this branch and tested with a stand-in. No account at the chat service exists yet, so chat is off
everywhere and has never talked to the real service. Decision: [ADR 0031](../decisions/0031-chat-with-stream.md). Setup:
[runbook, section 3a](../deployment/01-deployment-runbook.md#3a-stream-chat).

## What it is

| Chat | Who is in it | Opens | Read only from |
|---|---|---|---|
| Project | The student and the current mentor | A mentor is assigned | The result, a withdrawal or a refund; also while an accepted appeal is being marked |
| Cohort | Students whose access is live, and the course's instructors who are on the studio's team | The first student joins | The cohort's end date, or its cancelling |

A studio that is suspended has its chats set to read only. Taking a course or project off sale changes nothing in
its chats, because the people who have it keep it. Staff of a college or company are in no chat. Platform staff are
in none either: they read our copy, and only while a report or a complaint about it is open.

## Who may join: one function

`desiredChats` in `src/lib/chat/members.ts` works out from our tables who belongs in which chat and whether they can write.
Everything follows it: the pages, the token, the service's own list and the emails.

- **A page or token asks it live.** Someone who lost access is refused at once, whatever the service still believes.
- **`syncChats` makes the service match** (`src/lib/chat/sync.ts`). It compares with `ChatMember`, which is what we last told
  the service, and calls out only for a difference.
- **Doors that end access call `chatsChanged`** after their commit: a mentor assigned, replaced or suspended, a result, an
  appeal, a refund, a licence or seat that ends, a change of instructors, team or cohort. A door that is forgotten costs at
  most the time to the next sweep.
- **The sweep compares all chats** every 15 minutes. That also catches what ends by date, such as an access grant.
- **Once a day per open chat** the service's own list is read. It takes out anyone added by hand, and brings in messages
  whose event was lost.

**Order and failure.** One run at a time has a chat (`Chat.leaseUntil`). It removes first and adds last, then looks again in case
something changed meanwhile. `checkedAt` is empty while it works, so a run that stopped halfway is seen and repeated.

**Example.** Ravi mentors Asha's project. Staff replace him with Meera at 10:00. His page answers "not found" from that
moment. Seconds later the service drops him from the chat, also in a tab he left open, and adds Meera, who can read what
was said. If the service is down, the sweep at 10:15 does it.

**An appeal is marked blind.** The new mentor must not see the first scores, and the chat may hold them. So while an accepted appeal
is being marked the chat is read only and has the student alone. The new mentor joins after the result.

## What the browser may do

The browser connects to the service itself, with a token that our server makes for the signed-in person only and that ends
after an hour (`connectChat`). The service checks each action against the grants in `src/lib/chat/stream.ts`:
a member reads, writes, adds links and deletes their own messages; the teaching team can also delete in a cohort. No files,
edits, threads, reactions or calls. The kinds of chat that come with a new account let anybody open a chat with anybody, so
`applySettings` takes every right from them first and makes our own kinds last. Until it has run, no chat can be made.

`src/lib/chat/provider.ts` is the interface. Only `src/lib/chat/stream.ts` (server) and `src/lib/chat/client.ts` (browser)
know Stream, so our own chat could replace it.

## Messages, events and our copy

`POST /api/webhooks/stream` accepts an event only with a valid signature. It is stored in `WebhookEvent` once, by a hash of the
signed body, handled, and then emptied. A failure is tried again by the sweep, because the service itself only repeats within
seconds. Every step may run twice and in any order: a message is stored once by its id, a deletion that arrives first is
kept, and the time of the last reading only moves forward.

`ChatMessage` is our copy for reports and complaints. A deleted message keeps its text there. The whole chat goes, at the
service and here, a fixed time (`RETENTION.chats` in `src/lib/retention.ts`) after it closed, unless a report is open. When an account is erased (`src/lib/privacy/erase.ts`, which an open report holds up), the person and
their messages are deleted at the service and the text in our copy is emptied, also after an open report is closed.

## Notices and email

The other side is told. In a cohort the students hear about announcements only; an announcement counts only from the
teaching team, whatever a browser sends. A notice in the app comes at once, at most one for each chat and hour. An email
follows when a message stays unread for 10 minutes (`unreadChatEmails`): one until the person opens the chat again, never two
in an hour, without the words of the message, and at most `CHAT_DAILY_LIMIT` a day for everybody together. **Mute** stops both.

## Report, block, words

- **Report** opens the chat to staff on `/admin/chats` until they close it. Each reading writes an audit row, and so does taking a message down.
- **Block** hides a person's messages from the one who blocks and stops notices about them. The other is not told and can still write.
- **Word filter**: the service's English list (`WORD_FILTER`); a message with such a word is refused and its author told.
- **Contacts**: the page shows a hint when a draft seems to hold a phone number, an address or an invitation to another app
  (`sharesContact`). Nothing is stopped.

## Limits

- The service bills people who connect in a month. We count them in `ChatAccount.lastConnectedAt`, and staff get a notice at 70
  percent of `STREAM_MONTHLY_USER_LIMIT`. It also limits how many can be connected at once, which we don't count.
- `syncChats` reads all chats that are kept, in one query each for projects and cohorts. Look at it again at a few thousand.

## Where in code

`src/lib/chat/`, `src/actions/chat.ts`, `src/components/chat/`, `src/app/api/webhooks/stream/route.ts`. Tests:
`tests/integration/chats.test.ts`, `tests/unit/chat-rules.test.ts`, `tests/unit/chat-stream.test.ts`,
`tests/unit/chat-text.test.ts`, `tests/unit/chat-page.test.ts`, with the stand-in `tests/support/fake-chat.ts`.
