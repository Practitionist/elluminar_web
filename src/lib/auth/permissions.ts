import type { OrganizationRole } from "@/generated/prisma/enums";
import type { OrgSide } from "@/lib/auth/tenant-access";

/**
 * What each role of an organization may do: the only place that says so. Guards, server actions, menus and
 * queries name a right from this table and never list roles themselves, so a page, its menu entry and its
 * action cannot disagree (docs/decisions/0029-permission-table.md, `tests/unit/permissions.test.ts`).
 *
 * Platform admins pass every right; that is decided where a right is checked, not here. A right says nothing
 * about one course or one licence: the query that uses an id still proves whose it is.
 */
type RightSpec = {
  /** The side of the organization it works for. `whole`: both sides, so only the account must be open. */
  side: OrgSide | "whole";
  roles: readonly OrganizationRole[];
  /** Staff must have approved the side (for `whole`, the account) first. Without it, an applicant may prepare. */
  approval: boolean;
};

const OWNER = ["ORG_OWNER"] as const;
const MANAGERS = ["ORG_OWNER", "ORG_ADMIN"] as const;
const TEACHERS = ["ORG_OWNER", "ORG_ADMIN", "ORG_INSTRUCTOR"] as const;

export const RIGHTS = {
  /** Write courses, cohorts, quizzes and projects, and send them for review. Who has it may be named as teaching. */
  "content.edit": { side: "sell", roles: TEACHERS, approval: false },
  /** Cancel a cohort: its students are told and every buyer's money is asked back. */
  "cohorts.cancel": { side: "sell", roles: MANAGERS, approval: false },
  /** Put a file into the bucket that anyone can read, where it is online before anything of ours has seen it. */
  "pictures.upload": { side: "sell", roles: TEACHERS, approval: true },
  "prices.set": { side: "sell", roles: TEACHERS, approval: false },
  /** Choose who is named as a course's instructor or a project's author. */
  "names.choose": { side: "sell", roles: MANAGERS, approval: false },
  /** Run live classes and answer students' questions as the studio's team. */
  "students.teach": { side: "sell", roles: TEACHERS, approval: false },
  "work.grade": { side: "sell", roles: TEACHERS, approval: false },
  "coupons.view": { side: "sell", roles: MANAGERS, approval: false },
  /** Also stop one, and change its end or its number of uses. */
  "coupons.create": { side: "sell", roles: MANAGERS, approval: true },
  /** Answer a review of the studio's own course or project, in public and once. */
  "reviews.answer": { side: "sell", roles: MANAGERS, approval: false },
  "earnings.view": { side: "sell", roles: MANAGERS, approval: false },
  /** The studio's public details. */
  "studio.edit": { side: "sell", roles: MANAGERS, approval: false },
  "team.invite": { side: "sell", roles: MANAGERS, approval: true },

  /** The team's names, addresses and open invitations. */
  "team.view": { side: "whole", roles: MANAGERS, approval: false },
  /** Change a role, remove someone, cancel an invitation. Whoever has it can make an owner. */
  "team.manage": { side: "whole", roles: OWNER, approval: false },
  /** Send an open or declined invitation again, whatever role it gives. */
  "team.resend": { side: "whole", roles: OWNER, approval: true },
  /** Read how staff decided on it: whoever opened it did so by applying. */
  "application.view": { side: "whole", roles: OWNER, approval: false },
  "admins.invite": { side: "whole", roles: OWNER, approval: true },

  /** The portal of an organization that buys: its contracts, people and programmes. */
  "portal.view": { side: "buy", roles: MANAGERS, approval: false },
  /** Import a roster, and revoke or transfer seats. */
  "people.import": { side: "buy", roles: MANAGERS, approval: true },
  "contracts.request": { side: "buy", roles: MANAGERS, approval: true },
  "programs.edit": { side: "buy", roles: MANAGERS, approval: true },
  "reports.view": { side: "buy", roles: MANAGERS, approval: false },
  /** Billing details, proformas and invoices. */
  "billing.view": { side: "buy", roles: MANAGERS, approval: false },
  "billing.edit": { side: "buy", roles: OWNER, approval: false },
} as const satisfies Record<string, RightSpec>;

export type Right = keyof typeof RIGHTS;

/** The rights that a page or an action of one side can ask for. */
export type RightOn<Side extends OrgSide> = {
  [R in Right]: (typeof RIGHTS)[R]["side"] extends Side | "whole" ? R : never;
}[Right];

/** The roles that have a right, for the `where` of a query. */
export const rolesWith = (right: Right): OrganizationRole[] => [...RIGHTS[right].roles];

/** Whether a role has a right. Nobody without a membership does. */
export const roleMay = (role: OrganizationRole | null | undefined, right: Right): boolean =>
  !!role && rolesWith(right).includes(role);

type Viewer = {
  membershipRole: OrganizationRole | null | undefined;
  isPlatformAdmin: boolean;
};

/**
 * Grading authority. An ORG_STUDENT never has it, because the learners of a company or a college are members
 * too, and none of them may grade a peer.
 */
export const canGrade = (viewer: Viewer): boolean =>
  viewer.isPlatformAdmin || roleMay(viewer.membershipRole, "work.grade");

/**
 * Who a studio may invite. ORG_STUDENT is someone an organization brings in to learn, which the roster of
 * a buying organization does (`src/actions/roster.ts`). Nobody invites an owner.
 */
export const INVITABLE_ROLES = ["ORG_ADMIN", "ORG_INSTRUCTOR"] as const;
export type InvitableRole = (typeof INVITABLE_ROLES)[number];

/** The roles this person may put in a studio's invitation: only an owner makes an admin. */
export const invitableRoles = (viewer: Viewer): InvitableRole[] =>
  INVITABLE_ROLES.filter(
    (role) =>
      role !== "ORG_ADMIN" || viewer.isPlatformAdmin || roleMay(viewer.membershipRole, "admins.invite"),
  );
