/** What the chat page needs to know about a message's text. Pure, and used in the browser. */

export type TextPart =
  | { kind: "text" | "code" | "link"; text: string }
  | { kind: "block"; text: string };

const FENCE = /```[^\n`]*\n?([\s\S]*?)(?:```|$)/g;
const INLINE = /`([^`\n]+)`|(https?:\/\/[^\s<>"'`]+)/g;

/** Splits a message into text, `code`, links and code blocks. Nothing in it is ever treated as HTML. */
export function parseMessage(body: string): TextPart[] {
  const parts: TextPart[] = [];
  let at = 0;
  for (const match of body.matchAll(FENCE)) {
    parts.push(...parseLine(body.slice(at, match.index)));
    parts.push({ kind: "block", text: match[1]!.replace(/\n$/, "") });
    at = match.index + match[0].length;
  }
  parts.push(...parseLine(body.slice(at)));
  return parts;
}

function parseLine(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let at = 0;
  const push = (kind: "text" | "code" | "link", value: string) => {
    if (value) parts.push({ kind, text: value });
  };
  for (const match of text.matchAll(INLINE)) {
    push("text", text.slice(at, match.index));
    at = match.index + match[0].length;
    if (match[1]) {
      push("code", match[1]);
      continue;
    }
    // A full stop or bracket after a link belongs to the sentence.
    const link = match[2]!.replace(/[.,;:!?)\]]+$/, "");
    push(URL.canParse(link) ? "link" : "text", link);
    push("text", match[2]!.slice(link.length));
  }
  push("text", text.slice(at));
  return parts;
}

const CONTACTS = [
  // An Indian mobile number, with or without +91 and a gap in the middle.
  /(?<![\d.])(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?![\d.])/,
  /(?<!\w)\+[1-9]\d{0,2}(?:[\s-]?\d{2,5}){2,4}(?!\d)/,
  /(?<!\w)(?!git@)[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/i,
  /\b(?:wa\.me|t\.me|telegram\.me|discord\.gg|chat\.whatsapp\.com)\//i,
];

/** Whether the text seems to hold a phone number, an email address or an invitation to another chat app. */
export function sharesContact(body: string): boolean {
  const words = parseMessage(body)
    .filter((part) => part.kind === "text" || part.kind === "link")
    .map((part) => part.text)
    .join(" ");
  return holdsContact(words);
}

/** The same for a text in which nothing is code. */
export const holdsContact = (text: string): boolean => CONTACTS.some((contact) => contact.test(text));
