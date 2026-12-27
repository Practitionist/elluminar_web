/** What staff read about a message of the payment provider. Read in the browser too, so it holds no secrets. */

const KINDS: Record<string, string> = {
  "order.paid": "An order was paid",
  "payment.captured": "A payment arrived",
  "payment.failed": "A payment did not go through",
  "refund.processed": "A refund reached the buyer",
  "refund.failed": "A refund did not go through",
};

export function messageKind(eventType: string): string {
  if (KINDS[eventType]) return KINDS[eventType];
  if (eventType.startsWith("payment.dispute.")) return "A buyer disputes a payment at the bank";
  if (eventType.startsWith("subscription.")) return "A membership was paid or changed";
  return "Another message";
}

const ERROR_MAX = 300;

/**
 * An error without what can name a person: addresses, phone numbers, and everything between quotation marks, because an
 * error of the database repeats the values it was given. The end is kept, where such an error says what is wrong.
 */
export function errorWords(error: string | null): string {
  const text = (error ?? "")
    .replace(/^PERMANENT: /, "")
    .replace(/"[^"]*"?/g, "[left out]")
    .replace(/[^\s@()<>,;:=]+@[^\s@()<>,;]+/g, "[address left out]")
    .replace(/(?<![\w-])(?:\+\d[\d -]{8,}\d|[6-9]\d{9})(?![\w-])/g, "[number left out]")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "No error was stored.";
  return text.length > ERROR_MAX ? `…${text.slice(-ERROR_MAX)}` : text;
}

export const CLOSE_NOTE_MIN = 5;
export const CLOSE_NOTE_MAX = 500;
