/**
 * How the emails of a day are shared out. One number decides: what the email plan sends in a UTC day, set by an operator as
 * `EMAIL_DAILY_LIMIT` (`src/env.ts`). Every share is a part of it, so a larger plan needs no change here.
 */
export function sharesOf(total: number) {
  const part = (percent: number) => Math.floor((total * percent) / 100);
  const reminders = part(60);
  return {
    total,
    /** For reminders and everything else that is not a result or a refund. */
    reminders,
    /** What they leave for sign-up, password and receipt mail, and for results and refunds. */
    reserve: total - reminders,
    /**
     * Results and refunds, sent or refused. They take their share from the reserve, like a receipt, so no number of reminders
     * holds them back. Half of it stays for mail that goes out at once.
     */
    events: part(20),
    /** Of that, refunds: many come on one day when a cohort is cancelled, and a result must still find a place. */
    refunds: part(15),
    /**
     * A cohort was moved or cancelled. It goes to everybody in it at once, so it leaves places for the classes of the evening;
     * who finds none today gets it on one of the next days (`src/lib/learning/cohort-notices.ts`).
     */
    cohort: part(40),
    /** What can wait for tomorrow, so that a busy day of due dates leaves room for a class in the evening. The next ones are in it. */
    patient: part(30),
    /** Reminders of an invitation not accepted yet. One large roster must not use up the due dates' share. */
    invitation: part(15),
    /** Unread messages. The app shows them anyway. */
    chat: part(15),
    /** Asking for a review. */
    review: part(10),
    /** "Notify me": the messages and the questions. Something many people wait for opens to them over several days. */
    interest: part(20),
    /** Of that, the questions to typed addresses, which any visitor can cause. */
    question: part(10),
    /** What is new in a course, for teachers who asked for it. */
    courseNews: part(10),
  };
}
