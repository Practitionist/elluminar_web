import { createHash } from "node:crypto";

import { BRAND } from "@/lib/brand";
import type { OrgType } from "@/generated/prisma/enums";

/**
 * What the administrators of a college or company can see about a person in it, in the words people
 * read before they accept its invitation. It describes these, and must change with them:
 *  - the roster, team list, programme, licence and report pages under `src/app/(org)`;
 *  - the files made by `generateReport` in `src/lib/enterprise/reports.ts`;
 *  - the words and limits in `src/lib/enterprise/organization-view.ts`.
 *
 * Each acceptance is kept with the exact text (`NoticeVersion`). Any change to it is a new version,
 * which people who already accepted are asked to read on their dashboard. Nothing is blocked.
 */
export const ORGANIZATION_NOTICE = {
  sees: [
    "Your name, the email address of your account (the new one too, if you change it while you are in it), your role, and the day your seat became active.",
    "The programs and groups it puts you in, and how you stand in each program: enrolled, in progress, completed, and on which day, or dropped.",
    "For each project in its programs: not started, in progress, passed or not completed. Not completed means that you did not pass or that the project was stopped; it isn't told which. While you can still appeal, or a project is open again, it shows as in progress. When your seat or its licence ends, every project you have not passed shows as not completed.",
    "For each course it pays for: how far you are, in percent, whether you finished it, whether your access is open or has ended, and whether you were active this week, this month or not. Never the exact time. This includes what you did in the course before it paid, also through another college or company. If another college or company pays for the same course at the same time, both see the same progress.",
    "What you chose with its credit, on which day, and what it cost.",
  ],
  hidden: [
    "Your quiz answers and scores, the work you hand in, your marks, what a mentor writes to you, and any appeal.",
    "What you buy yourself, and your payments. One exception: a course in its program that you also have yourself shows as done once you finish it.",
    "Your credentials, unless you share them.",
  ],
  ifNot:
    "If you don't accept, you don't get what it pays for, and nothing else changes: you can use an account of your own as before. It sees the address it typed and that you have not accepted. If you decline, it sees that. It also sees when the reminders to that address were stopped.",
  leaving:
    "If you leave, or it ends your place, the access that came with your seat ends and unfinished projects from it stop. What you chose with its credit stays open until its credit ends, and until then it sees your progress in it. Finished projects and credentials stay yours. It can still download the record of what it paid for, with your name and email address as they were on the day you left; later changes are not shown.",
} as const;

export const ORGANIZATION_NOTICE_BODY = [
  `What a college or company that invites you to ${BRAND.name} can see`,
  "Its administrators can see:",
  ...ORGANIZATION_NOTICE.sees.map((line) => `- ${line}`),
  "They can't see:",
  ...ORGANIZATION_NOTICE.hidden.map((line) => `- ${line}`),
  ORGANIZATION_NOTICE.ifNot,
  ORGANIZATION_NOTICE.leaving,
].join("\n");

/** Names the text a page showed, so that an answer is never recorded against words the person did not see. */
export const ORGANIZATION_NOTICE_KEY = createHash("sha256")
  .update(ORGANIZATION_NOTICE_BODY)
  .digest("hex")
  .slice(0, 16);

/** Colleges and companies report on their people; an author's studio has a team and no reports. */
export const hasOrganizationNotice = (type: OrgType) => type !== "CREATOR";
