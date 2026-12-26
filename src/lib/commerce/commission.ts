/**
 * The commission an organization sells at, or null for the platform's default. The platform's own
 * organization keeps the whole sale: its share is all of the taxable amount, so nothing is booked as
 * owed to a seller, and a refund or a lost dispute takes back exactly that.
 */
export function sellerCommissionBps(organization: {
  isPlatform: boolean;
  commissionBps: number | null;
}): number | null {
  return organization.isPlatform ? 10_000 : organization.commissionBps;
}
