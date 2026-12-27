/**
 * Why staff block an account. The person reads it in the email. DRAFT, waiting for the owner. Read in the browser too, so it
 * holds no secrets.
 */
export const BLOCK_REASONS = {
  FRAUD: "Payments, refunds or coupons were used in a way that looks like fraud",
  ABUSE: "You insulted, threatened or harassed other people",
  SHARING: "Your account was used by several people, or our content was passed on",
  CONTENT: "You published or sent something that the law or our terms don't allow",
  SECURITY: "The account was used to attack or disturb the service",
  TAKEN_OVER: "It looks as if somebody else got into your account",
} as const;

export type BlockReason = keyof typeof BLOCK_REASONS;
export const BLOCK_REASON_CODES = Object.keys(BLOCK_REASONS) as [BlockReason, ...BlockReason[]];
export const BLOCK_NOTE_MAX = 500;

/** What is stored, and exactly what the person reads. */
export const blockWords = (reason: BlockReason, note: string) =>
  [`${BLOCK_REASONS[reason]}.`, note].filter(Boolean).join(" ");
