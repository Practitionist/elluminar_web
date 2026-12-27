# ADR 0038: A copy of one's data, and the erasure of an account

- **Status**: Proposed on 2026-12-27. Built and switched off (`privacy-requests` at `/admin/flags`) until the owner has approved the words. "Decided by engineering" and "For the lawyer" are open.
- **Date**: 2026-12-27
- **Author**: Platform engineering
- **Related**: [0026](0026-consumer-rules-2027.md) (dates of the law), [0016](0016-double-entry-ledger.md) (final rows), [0031](0031-chat-with-stream.md), [0032](0032-uploaded-video.md), [Security](../start-here/06-security.md), issue #51

## Context

From 13 May 2027 people in India have the right to get their data and to have it erased. Until now they asked through the complaints form, and somebody would have done it by hand in more than a hundred tables. An account is never deleted, because invoices, the books and certificates point to it; it can only be emptied.

## Decision

**Each request is a row with a deadline** (`PrivacyRequest`): a copy, a correction or an erasure, due one month after it came in. Staff see the open ones on `/admin/privacy`, the nearest deadline first, and the daily job reminds them. A complaint about personal data becomes such a request with one button, and the complaint is answered by it.

**A copy is made while the person waits.** `/account/data` asks for the password, or for a sign-in in the last 15 minutes from somebody who has none. The answer is one JSON file. It is stored nowhere. It has what the person gave us and what is about them. Names of other people, notes of staff, anything about fraud and secrets are left out. A mentor's own reviews are listed without their words, which are about a student. Files are links that work for an hour. Somebody who can't sign in gets it with a link that staff send to the address of the account after checking who is asking: signed, for 48 hours, and good for one download. Nothing is stored for it either, because the copy is made when the button is pressed.

**An erasure waits 7 days and can be stopped.** Then the daily job looks at what is in the way: an open payment, refund, dispute, complaint or project; for a mentor, a project or unpaid fees; being the only owner of an organisation; being staff. The page and an email say which. It looks again every day.

**One list decides about every table** (`src/lib/privacy/personal-data.ts`): what goes, what is emptied, what stays and on what ground, and whether it is in the copy. A unit test reads the schema and fails when a table, a column that points to a person or a text column is not on it. An integration test gives one person a row almost everywhere, erases them and searches every text column of every table for their name, address and phone number. They may be found only where the list says so.

**Our database first, in one transaction; then the suppliers.** Chat, payment provider and storage are asked after the commit, and each can be asked again. The request stays open until all have answered. The video host never had anything of a person, and the email provider keeps no list of people. The last email goes to the old address, which then exists nowhere in our database outside the invoices.

**Example.** Asha asks on 1 June. On 8 June a refund is on its way, so she gets an email and nothing happens. It arrives on the 10th. On the 11th her account is empty and she is signed out everywhere. Her invoice still has her name, her certificate says "Name removed", and the mentor's marking of her project stays. On the 12th she signs up again with the same address: a new person, without her old courses, invitations or seats.

## The issue's recommendations, built as they are

1. **Certificates stay valid without the name.** The person can ask to have them deleted too.
2. **7 days of waiting.**

## Reviews and "Notify me"

The person chooses before they confirm, and the choice is stored on the request, because the erasure comes 7 days later. **Deleted**
is chosen from the start: the review goes with its earlier texts, the studio's answer and the reports about it, and the average of the item is
worked out anew. **Kept** means that the text stays as written, without the name and without "Passed"; the page says so, because a text can tell
who wrote it. A review that was taken down goes either way. What the person did to reviews of others, as staff or for a studio, goes on
pointing to the emptied account. Entries under "Notify me" go by account and by address.

## Decided by engineering, waiting for the owner

1. **What is left of a paid membership or course is lost** and not paid back. The page says so before the person confirms.
2. **A mentor is paid first**, then erased. **Staff** lose the staff role first.
3. **A mentor's text in a homework comment goes**, because it can name the student and is of no use without the homework.
4. **A coupon can be used again** by somebody who was erased and signs up anew. The same goes for somebody who was banned. To prevent it we would have to keep a trace of the address.
5. **An address of an organisation that is exactly the person's own** (support or bills) is taken out. The other owners must enter a new one.

## Rows that are final

Triggers refuse changes to the books, invoices, audit rows, consent answers, approved project versions and completed markings. None is ever switched off. Only two of them can hold a person's name:

- **Invoices.** The law wants the name on them.
- **The mentor's words in a completed marking** (`project_reviews.summary`, `rubric_scores.comment`). A mentor can write "Asha, the tests are missing".

For the second, the smallest rule would be: the triggers `project_reviews_guard` and `rubric_scores_guard` let these two columns, and nothing else in the row, become empty when the run's student has `erased_at`. The decision, the scores and the date stay final. It is not built: the markings would lose their reasons, and the lawyer should say first whether they are personal data once the account has no name.

## For the lawyer

1. A rule of the new law (8(3), reported by law firms) asks to keep some data and logs for a year. Does it stop an erasure at once?
2. May a college keep the name of a student who asked us to erase it? Until there is an answer it keeps the name and address of the day the student left (`Membership.leftName`). Taking it away later is easy, bringing it back is not.
3. The times marked as proposals in [Security](../start-here/06-security.md), "How long data is kept".

## Rejected

- **Deleting the row in `users`.** Invoices and the books would point to nobody, or go with it.
- **Storing the copy and mailing a link.** It would be a second place with everything about a person.
- **Asking the suppliers inside the transaction.** A slow one would hold locks on half the database, and its deletion can't be rolled back.
- **Refusing a request while something is open.** The deadline runs from the day of asking, so it is recorded and waits.
- **A hash of the old address**, to recognise somebody who comes back. It is still personal data.

## Consequences

- A new table or text column needs a line in the list before the tests pass.
- After a restore from a backup, erasures that are missing in it must be done again. `privacy_requests` itself is in the backup, so the newer part of the list has to be taken from the database that was lost, or from the last emails ([runbook](../deployment/01-deployment-runbook.md), section 13a).
- If the process stops between the commit and the last email, that email is never sent, because its address is gone.
- A payment message that could not be processed keeps its text, with an address in it, until somebody has dealt with it.
- Razorpay keeps its own records of payments, as its licence demands. We can't delete them.

## Revisit when

The lawyer has answered, the rules change, or a copy becomes too large to make in one request.
