import type { LicenseKind, OrgType } from "@/generated/prisma/enums";
import { tenantLabels } from "@/lib/enterprise/labels";
import { formatIstDate, formatIstDateTime } from "@/lib/ist";
import { GST_STATES } from "@/lib/validation/gst";

/** What a college's or company's documents say, for the proforma and the invoice alike. */

export type BillingOrganization = {
  displayName: string;
  legalName: string | null;
  billingAddress: string | null;
  stateCode: string | null;
  gstin: string | null;
};

export type BillingDetails = Omit<BillingOrganization, "displayName"> & {
  billingEmail: string | null;
};

/** Only these fields, so that a page never sends the rest of the organisation's row to the browser. */
export const billingDetailsOf = (org: BillingDetails): BillingDetails => ({
  legalName: org.legalName,
  billingAddress: org.billingAddress,
  stateCode: org.stateCode,
  gstin: org.gstin,
  billingEmail: org.billingEmail,
});

/** The buyer as printed. The state ends the address; its code decides the tax split after GST registration. */
export function buyerFrom(org: BillingOrganization) {
  const stateCode = org.stateCode ?? org.gstin?.slice(0, 2) ?? null;
  const state = stateCode ? GST_STATES[stateCode] : undefined;
  return {
    name: org.legalName ?? org.displayName,
    address: org.billingAddress ? [org.billingAddress, state].filter(Boolean).join("\n") : null,
    gstin: org.gstin,
    stateCode,
  };
}

/** What the contract buys, in one line. */
export function contractDescription(contract: {
  kind: LicenseKind;
  seats: number;
  startsAt: Date;
  endsAt: Date;
  program: { title: string } | null;
  organization: { type: OrgType };
}): string {
  const { member, members } = tenantLabels(contract.organization.type);
  const people = `${contract.seats} ${(contract.seats === 1 ? member : members).toLowerCase()}`;
  const what = {
    PROGRAM: `Programme “${contract.program?.title ?? ""}” for ${people}`,
    CATALOG: `Access to courses for ${people}`,
    CREDIT_POOL: "Prepaid credit for courses and projects",
  }[contract.kind];
  return `${what}, ${formatIstDate(contract.startsAt)} to ${formatIstDate(contract.endsAt)}`;
}

export type BankAccount = {
  bankAccountName: string;
  bankName: string;
  bankAccountNumber: string;
  bankIfsc: string;
};

/** The account to pay into, or null until staff have entered it. */
export function bankAccountFrom(settings: {
  [K in keyof BankAccount]: string | null;
}): BankAccount | null {
  const { bankAccountName, bankName, bankAccountNumber, bankIfsc } = settings;
  if (!bankAccountName || !bankName || !bankAccountNumber || !bankIfsc) return null;
  return { bankAccountName, bankName, bankAccountNumber, bankIfsc };
}

/** Whether a proforma still shows the account that is ours today. Money must never be sent to another. */
export const sameBankAccount = (
  shown: { bankAccountNumber: string; bankIfsc: string },
  today: { bankAccountNumber: string | null; bankIfsc: string | null },
) => shown.bankAccountNumber === today.bankAccountNumber && shown.bankIfsc === today.bankIfsc;

const DAY_MS = 86_400_000;

/**
 * Until when no proforma goes out after our bank account was entered or changed, or null. A stolen staff account
 * could otherwise send colleges a false account at once; in a day somebody reads the warning.
 */
export function bankHoldUntil(settings: { bankChangedAt: Date | null }, now: Date): Date | null {
  if (!settings.bankChangedAt) return null;
  const until = new Date(settings.bankChangedAt.getTime() + DAY_MS);
  return until > now ? until : null;
}

export const bankHoldMessage = (until: Date) =>
  `Our bank account was changed. For safety no proforma can be issued or emailed until ${formatIstDateTime(until)}.`;

/** "ends in 1234", for people who must recognise an account and not copy it. */
export const accountEnding = (accountNumber: string | null) =>
  accountNumber ? `…${accountNumber.slice(-4)}` : null;

/** Shown before a payment or a proforma that needs the state for its tax. */
export const STATE_NEEDED_MESSAGE =
  "Add the state under Billing details first. We are registered for GST, and a tax invoice needs the buyer's state.";

/** Everything that stops a proforma, in words for staff. Empty when it can be issued. */
export function proformaBlockers(input: {
  valueConfirmed: boolean;
  owedMinor: bigint;
  supplierKnown: boolean;
  bankKnown: boolean;
  bankHeldUntil: Date | null;
  gstRegistered: boolean;
  buyer: { address: string | null; stateCode: string | null };
  legalName: string | null;
}): string[] {
  const blockers: string[] = [];
  if (!input.valueConfirmed) blockers.push("Confirm what the contract is worth first.");
  else if (input.owedMinor <= 0n) blockers.push("This contract is paid in full.");
  if (!input.supplierKnown) blockers.push("Our company details for invoices are not set yet. Enter them under Company details.");
  if (!input.bankKnown) {
    blockers.push("Our bank details are not set yet. Enter them under Company details.");
  }
  if (input.bankHeldUntil) blockers.push(bankHoldMessage(input.bankHeldUntil));
  if (!input.legalName || !input.buyer.address) {
    blockers.push("Add the legal name and address under Billing details first.");
  } else if (input.gstRegistered && !input.buyer.stateCode) {
    blockers.push(STATE_NEEDED_MESSAGE);
  }
  return blockers;
}
