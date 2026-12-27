import type { MentorStatus, OrgSideStatus, OrgStatus } from "@/generated/prisma/enums";
import { buyingStatus, isSeller, sellingStatus } from "@/lib/auth/tenant-access";

/**
 * Where an application stands and what happens next, in the applicant's words. The same decision
 * refuses an application and switches off something that was open, so "Not open" says both.
 */
export type Application = {
  label: "Under review" | "Approved" | "Paused" | "Ended" | "Not open";
  tone: "distinction" | "success" | "neutral";
  next: string;
};

const REFUSED = {
  label: "Not open",
  tone: "neutral",
  next: "We didn't approve this, or we switched it off. Write to us through the contact page to ask why, or to have it looked at again.",
} satisfies Application;

const waiting = (next: string): Application => ({
  label: "Under review",
  tone: "distinction",
  next,
});
const approved = (next: string): Application => ({ label: "Approved", tone: "success", next });

export function organizationApplication(org: {
  status: OrgStatus;
  sellStatus: OrgSideStatus;
  buyStatus: OrgSideStatus;
}): Application {
  const sells = isSeller(org);
  switch (sells ? sellingStatus(org) : buyingStatus(org)) {
    case "APPROVED":
      return approved(
        sells
          ? "Next: write a course or a project and send it for review. It goes on sale once we approved it."
          : "Next: ask for a contract, then bring in your people.",
      );
    case "PENDING":
      return waiting(
        sells
          ? "Our team reads your application. You can already write courses and projects; they can go on sale once your studio is approved. The answer appears here."
          : "Our team reads your application. You can already look around; contracts, people and programs open once it is approved. The answer appears here.",
      );
    default:
      return REFUSED;
  }
}

export function mentorApplication(status: MentorStatus): Application {
  switch (status) {
    case "APPLIED":
    case "IN_REVIEW":
      return waiting(
        "Our team reads your application. You get a notification here once it is decided. After that, projects to review come to your mentor desk.",
      );
    case "ACTIVE":
      return approved("Next: projects to review come to your mentor desk.");
    case "PAUSED":
      return {
        label: "Paused",
        tone: "neutral",
        next: "You get no new projects for now. Write to us through the contact page to start again.",
      };
    case "EXITED":
      return {
        label: "Ended",
        tone: "neutral",
        next: "You no longer review projects here. Write to us through the contact page if you want to come back.",
      };
    case "SUSPENDED":
      return REFUSED;
  }
}
