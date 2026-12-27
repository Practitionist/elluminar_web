import type { OrgSideStatus, OrgStatus, OrgType } from "@/generated/prisma/enums";

/**
 * What an organization may do. It has a selling side (the studio: author, price and sell courses and
 * projects) and a buying side (the org portal: contracts, rosters, programmes, credit), and staff
 * approve each on its own. `Organization.type` says only what it calls itself: never decide with it.
 *
 * Membership and org role say nothing about this. A college's ORG_OWNER is a legitimate member of a
 * legitimate tenant, and would sail through a membership+role gate on `/studio/<their-slug>` and
 * start authoring marketplace courses. Hiding the surface in the sidebar (`lib/nav/surfaces.ts`) is
 * UX, not authorization. Keep the predicates pure and in one place so the route guard, the
 * server-action guard, the queries and the tests can't drift.
 *
 * Today an organization has exactly one side (CHECK `organizations_one_side_for_now`, ADR 0028).
 */
export type OrgSide = "sell" | "buy";

type Selling = { status: OrgStatus; sellStatus: OrgSideStatus };
type Buying = { status: OrgStatus; buyStatus: OrgSideStatus };

/** A side as it stands: its own approval, held back while the account itself isn't approved. */
function effective(account: OrgStatus, own: OrgSideStatus): OrgSideStatus {
  if (own === "NONE") return "NONE";
  if (own === "SUSPENDED" || account === "SUSPENDED" || account === "CLOSED") return "SUSPENDED";
  return account === "APPROVED" ? own : "PENDING";
}

export const sellingStatus = (org: Selling) => effective(org.status, org.sellStatus);
export const buyingStatus = (org: Buying) => effective(org.status, org.buyStatus);

/** May sell and publish now. */
export const canSell = (org: Selling) => sellingStatus(org) === "APPROVED";
/** May buy for its people now. */
export const canBuy = (org: Buying) => buyingStatus(org) === "APPROVED";

/** Has the side at all, approved or not: whose surface it is, and who may read what belongs to it. */
export const isSeller = (org: Pick<Selling, "sellStatus">) => org.sellStatus !== "NONE";
export const isBuyer = (org: Pick<Buying, "buyStatus">) => org.buyStatus !== "NONE";

/** The four questions above, for a `where` on organizations. */
export const APPROVED_SELLER = { status: "APPROVED", sellStatus: "APPROVED" } as const;
export const APPROVED_BUYER = { status: "APPROVED", buyStatus: "APPROVED" } as const;
export const SELLER = { sellStatus: { not: "NONE" } } as const;
export const BUYER = { buyStatus: { not: "NONE" } } as const;

/** The side an applicant asks for by saying what they are, in the given state. */
export function sidesFor(type: OrgType, status: Exclude<OrgSideStatus, "NONE">) {
  const side: OrgSide = type === "STUDIO" ? "sell" : "buy";
  return {
    sellStatus: side === "sell" ? status : "NONE",
    buyStatus: side === "buy" ? status : "NONE",
  } satisfies Record<string, OrgSideStatus>;
}

/** The state of the account that follows from its sides: open while one is, and off when none is left. */
export function accountStatusFor(sides: {
  sellStatus: OrgSideStatus;
  buyStatus: OrgSideStatus;
}): Extract<OrgStatus, "APPROVED" | "APPLIED" | "SUSPENDED"> {
  const states = [sides.sellStatus, sides.buyStatus];
  if (states.includes("APPROVED")) return "APPROVED";
  return states.includes("PENDING") ? "APPLIED" : "SUSPENDED";
}

/**
 * Why this organization may not be used here, or null. Status is a capability requirement, not a
 * blanket gate:
 *
 *  - No such side: `wrong-surface`.
 *  - Side or account suspended, or account closed: nothing. It was switched off.
 *  - Waiting for staff: may use its surface — an applicant is meant to draft while waiting (the
 *    layouts show them a banner) — but may not do anything that needs the platform's approval.
 *    Rights that reach people outside, sell or commit say so in
 *    `permissions.ts` (`approval`).
 *  - Platform admins are never blocked: they have to be able to open a suspended tenant to deal
 *    with it. There is no preview-deploy override: dashboards are reviewed with seeded per-role
 *    accounts, never by switching authorization off for a hostname.
 *
 * Without a side (team management, which both have) only the account counts.
 */
export function tenantDenial(input: {
  org: Selling & Buying;
  side?: OrgSide;
  requireApproved?: boolean;
  isPlatformAdmin: boolean;
}): "wrong-surface" | "inactive" | "not-approved" | null {
  const { org, side } = input;
  if (input.isPlatformAdmin) return null;
  const state = side
    ? side === "sell"
      ? sellingStatus(org)
      : buyingStatus(org)
    : effective(org.status, "APPROVED");
  if (state === "NONE") return "wrong-surface";
  if (state === "SUSPENDED") return "inactive";
  if (input.requireApproved && state !== "APPROVED") return "not-approved";
  return null;
}

/**
 * The surface a tenant actually belongs to — where a denied user is sent, so a wrong-surface URL
 * lands on the right dashboard instead of a dead end.
 */
export function tenantHomePath(org: { slug: string } & Pick<Selling, "sellStatus">): string {
  return isSeller(org) ? `/studio/${org.slug}` : `/org/${org.slug}`;
}
