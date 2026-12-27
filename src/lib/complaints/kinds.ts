import type { ComplaintKind, ComplaintStatus } from "@/generated/prisma/enums";

/** What a complaint can be about, in the words of the form. */
export const COMPLAINT_KINDS: Record<ComplaintKind, string> = {
  PURCHASE: "An order, a payment or a refund",
  LEARNING: "A course, a project, a mentor or a marking",
  PERSONAL_DATA: "My personal data or my account",
  CONTENT: "Something on this site that should be taken down",
  INTIMATE_OR_IMPERSONATION:
    "A private or faked picture of me, or someone pretending to be me",
  LEGAL_ORDER: "An order of a court or of the government to take something down",
  OTHER: "Something else",
};

/** Where a complaint stands, for the person who sent it. */
export const COMPLAINT_STATUS: Record<ComplaintStatus, string> = {
  OPEN: "Received. Nobody has confirmed reading it yet.",
  ACKNOWLEDGED: "Read by our grievance officer, and being looked into.",
  CLOSED: "Answered.",
  SPAM: "Closed, because we did not take it for a complaint. If we were wrong, please send it again.",
};

/** Not answered yet. */
export const WAITING = ["OPEN", "ACKNOWLEDGED"] as const satisfies readonly ComplaintStatus[];
