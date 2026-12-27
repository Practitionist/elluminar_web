/**
 * Why staff take a certificate back: the reasons that section 6 of the terms names. The person reads it, the public page
 * never says it. DRAFT, waiting for the owner. Read in the browser too, so it holds no secrets.
 */
export const CERTIFICATE_REASONS = {
  PLAGIARISM: "The work, or a large part of it, was copied from somebody else",
  IMPERSONATION: "Somebody else did the work, or took part in the calls in your place",
  AI_NOT_SAID: "AI made the work, or a large part of it, and you handed it in as your own without saying so",
  OTHER: "The certificate was gained in another dishonest way",
} as const;

export type CertificateReason = keyof typeof CERTIFICATE_REASONS;
export const CERTIFICATE_REASON_CODES = Object.keys(CERTIFICATE_REASONS) as [CertificateReason, ...CertificateReason[]];
export const CERTIFICATE_NOTE_MIN = 10;
export const CERTIFICATE_NOTE_MAX = 1000;

/** What is stored, and exactly what the person reads. */
export const certificateWords = (reason: CertificateReason, note: string) => `${CERTIFICATE_REASONS[reason]}. ${note}`;
