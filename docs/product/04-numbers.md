---
title: Numbers
type: reference
status: live
last-reviewed: 2026-12-27
---

# Numbers

What we count, who sees it, and what each number means. Everything is worked out from rows that the application keeps
anyway: there is no event table, no analytics service, no script and no cookie for it, and nothing is sent anywhere.
Visits before someone makes an account are not counted: we use no analytics service and no analytics cookie, so we don't know how many people looked and left.

| Page | For | Code |
|---|---|---|
| `/admin/numbers` | platform admins | `src/lib/numbers/path.ts`, `src/lib/numbers/money.ts` |
| `/studio/[tenantSlug]/courses/[courseId]/numbers` and the same for a project | whoever has the right `students.teach` in that studio | `src/lib/numbers/studio.ts` |

The definitions below are the texts of the page (`src/lib/numbers/words.ts`). A unit test compares the two.

## Who is counted

Left out of all numbers about people: staff, invented demo accounts, and everyone in the team of a studio, college or company. The rule is one function, `countedPerson` in `src/lib/numbers/people.ts`. On a studio's page only that
studio's own team is left out, so an instructor who studies elsewhere is a student there. Somebody who was in a team once
stays left out. A mentor counts like anyone else.

An erased account still counts, without a name. Erasing deletes the cart and the confirmation of the address, and gives the
account an address that looks like a demo one. `countedPerson` and `signUpPath` allow for that.

Someone who answers no to the age question and deletes the account at once is gone completely, and is not counted.

## The path to the first purchase

For people who signed up in the last 12 months (or 52 weeks), by the Indian month or week in which they signed up. A
person counts once in each step.

| Number | What it means |
|---|---|
| Made an account | Everyone who made an account in that time and did not come through an organisation; an account that was erased since still counts, without a name. |
| Confirmed the address | Their email address is confirmed; the day it happened is not recorded, so there is no typical time. |
| Put something in the cart | They have, or had, a cart; a cart left for 30 days is only marked as left, so it still counts, but the cart of an erased account is deleted, so an erased person counts here only if they also started an order. |
| Started an order | They went on to pay for a course, a project or a membership, whether or not they paid; an order that ran out counts here and not in the next step. |
| Paid | They paid more than nothing at least once, and it stays counted when the money was given back later. |
| Started to learn | They started a lesson or a project they had paid for; a text counts only once they mark it as done, because opening it is not recorded. |
| Handed in work | They handed in homework or a step of a project they had paid for; many courses have no homework, so this can be lower than the next step. |
| Finished | They finished a course, or got the final marking of a project, whether they passed or not, that they had paid for. |

The typical time is the middle one (the median) from making the account to the first time the step was reached: half of the people who got there were faster.

"Confirmed", "cart" and "order" also count whoever got further, so no step is smaller than a later one up to "Paid".

People who came another way have their own lines:

| Number | What it means |
|---|---|
| All accounts | Every account made in that time, whichever way the person came. |
| Through an organisation | People who took up a college's or company's invitation, seat, programme or credit and never paid themselves; they are left out of the steps above. |
| Only for free | People who study something and never paid for anything, neither themselves nor through an organisation; they also count in the first steps above. |

**Timers.** A daily job marks a cart as left after 30 days and an unpaid order as run out. Neither deletes the row, so both
numbers stay right. We don't show how many carts are open now: that number would drop because of the timer and not because
of people.

## Money

By Indian month, in paise, from the cash account of the ledger, so it agrees with the books.

| Number | What it means |
|---|---|
| Paid orders | Orders above zero that were paid in that month, from the ledger; a free order, an order that ran out and a test payment are none. |
| Paid for orders | What the buyers paid for those orders, tax and the studios' shares included. |
| Membership payments | Each monthly or yearly payment for a membership that arrived in that month. |
| Paid for memberships | What was paid for memberships in that month, tax included. |
| Given back | Refunds and lost payment disputes booked in that month, whenever the sale was, less refunds that failed at the bank. |

The money is what the books say, so a real purchase by staff or by a studio's team is in it; contracts of colleges and companies are not, they are under Contracts.

A payment that arrived too late or twice and was sent straight back (`holdForRefund`) was never a sale. It is in no column.

## A studio's course or project

How many joined, how far they are, where they stop, and the results of quizzes, homework and the final marking, for
everyone together. It never shows a name, and never says how many came through a college or company.

**Small numbers.** Each number is shown as the group of five it falls in ("10 to 14"), and below five, nought included, as
"fewer than 5" (`src/lib/numbers/threshold.ts`). Hiding single small numbers would not be enough: they could be worked out
from the total and the others. In groups of five, the difference between any two numbers on the page is nought or at least
five. Exact counts never leave the server. With fewer than five people the page shows nothing else.

What it does not prevent: someone who looks every day and knows who joined can sometimes guess what moved a number from one
group to the next. The team sees its students' homework by name anyway, on the page for grading.

- **Joined:** everyone who ever had the course or project, also people who left or got their money back. Someone with the
  course in two cohorts is one person. Of someone who did a project more than once, the newest time counts.
- **Where people stop:** how many finished this lesson, or handed in this step, or a later one. For a project only the
  steps of the version on sale, or the last one that was.
- **Results:** the best try of a quiz, the newest marked homework, the result of the final marking.

## Speed

The owner's page is kept for 10 minutes. Its query reads the accounts of a year and finds everything else through the
indexes on the person; the money goes through `ledger_transactions(kind, posted_at)`. Accounts have no index on their date:
reading all of them is fast up to some hundred thousand. Add one when that is no longer true.
