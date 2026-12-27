import { firstOwnLink } from "./layout";

/**
 * The words of the daily summary: each email that waited, by its subject and the page it is about. Relative imports only, as
 * in `./layout.ts`, so the screenshot run can draw it.
 */
export function summaryContent(
  emails: Array<{ subject: string; text: string }>,
  appUrl: string,
): { subject: string; text: string } {
  return {
    subject: `Your daily summary: ${emails.length} ${emails.length === 1 ? "message" : "messages"}`,
    text: [
      "This is what waited for you:",
      ...emails.map(({ subject, text }) => [subject, firstOwnLink(text, appUrl)].filter(Boolean).join("\n")),
    ].join("\n\n"),
  };
}
