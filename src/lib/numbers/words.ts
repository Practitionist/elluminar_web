/**
 * What each number means, in one sentence. The page "Numbers" shows these, and docs/product/05-numbers.md repeats them
 * word for word (`tests/unit/numbers.test.ts` compares the two).
 */

export const STEPS = {
  account: { label: "Made an account", means: "Everyone who made an account in that time and did not come through an organisation; an account that was erased since still counts, without a name." },
  confirmed: { label: "Confirmed the address", means: "Their email address is confirmed; the day it happened is not recorded, so there is no typical time." },
  cart: { label: "Put something in the cart", means: "They have, or had, a cart; a cart left for 30 days is only marked as left, so it still counts, but the cart of an erased account is deleted, so an erased person counts here only if they also started an order." },
  ordered: { label: "Started an order", means: "They went on to pay for a course, a project or a membership, whether or not they paid; an order that ran out counts here and not in the next step." },
  paid: { label: "Paid", means: "They paid more than nothing at least once, and it stays counted when the money was given back later." },
  started: { label: "Started to learn", means: "They started a lesson or a project they had paid for; a text counts only once they mark it as done, because opening it is not recorded." },
  handedIn: { label: "Handed in work", means: "They handed in homework or a step of a project they had paid for; many courses have no homework, so this can be lower than the next step." },
  finished: { label: "Finished", means: "They finished a course, or got the final marking of a project, whether they passed or not, that they had paid for." },
} as const;

export type StepKey = keyof typeof STEPS;
export const STEP_KEYS = Object.keys(STEPS) as StepKey[];

export const OTHER_WAYS = {
  accounts: { label: "All accounts", means: "Every account made in that time, whichever way the person came." },
  organization: { label: "Through an organisation", means: "People who took up a college's or company's invitation, seat, programme or credit and never paid themselves; they are left out of the steps above." },
  free: { label: "Only for free", means: "People who study something and never paid for anything, neither themselves nor through an organisation; they also count in the first steps above." },
} as const;

export const MONEY = {
  orders: { label: "Paid orders", means: "Orders above zero that were paid in that month, from the ledger; a free order, an order that ran out and a test payment are none." },
  ordersMinor: { label: "Paid for orders", means: "What the buyers paid for those orders, tax and the studios' shares included." },
  charges: { label: "Membership payments", means: "Each monthly or yearly payment for a membership that arrived in that month." },
  chargesMinor: { label: "Paid for memberships", means: "What was paid for memberships in that month, tax included." },
  returnedMinor: { label: "Given back", means: "Refunds and lost payment disputes booked in that month, whenever the sale was, less refunds that failed at the bank." },
} as const;

export const TYPICAL_TIME =
  "The typical time is the middle one (the median) from making the account to the first time the step was reached: half of the people who got there were faster.";
export const LEFT_OUT =
  "Left out of all numbers about people: staff, invented demo accounts, and everyone in the team of a studio, college or company.";
export const MONEY_IS_WHOLE =
  "The money is what the books say, so a real purchase by staff or by a studio's team is in it; contracts of colleges and companies are not, they are under Contracts.";
export const NOT_COUNTED =
  "Visits before someone makes an account are not counted: we use no analytics service and no analytics cookie, so we don't know how many people looked and left.";
