import type { BrowserKind } from "@/lib/notices/kinds";

/**
 * All that a message in the browser says. It can appear on a locked screen, and it passes the servers of the browser's maker,
 * although encrypted. So the words come from here alone: no marks, no result, no money, no title and no name.
 */
export const BROWSER_WORDS: Record<BrowserKind, string> = {
  result: "There is news about a result. Open the page to see it.",
  review: "There is a new review or certificate for you.",
  "project-change": "Something changed in your project or your access.",
  "class-change": "A class or call was set, moved or cancelled.",
  "cohort-change": "Your cohort was moved or cancelled.",
  "class-reminder": "You have a class or call coming up.",
  "due-soon": "A due date is coming near.",
  "chat-message": "You have a new message.",
  "discussion-reply": "Somebody replied to your question.",
  application: "There is an answer to your application.",
  teaching: "There is something new in one of your courses.",
  "mentor-work": "There is news about your work as a mentor.",
  studio: "There is news from your studio.",
};
