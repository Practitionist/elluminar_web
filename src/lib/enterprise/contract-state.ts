import type { PillTone } from "@/components/shared/pill";
import type { LicenseStatus } from "@/generated/prisma/enums";
import { formatIstDate } from "@/lib/ist";

/**
 * Where a contract with a college or company stands, from its licence, what is settled and its open
 * proforma. Nothing here is stored: `LicenseStatus` decides access, and money and dates say the rest.
 */
export type ContractFacts = {
  status: LicenseStatus;
  confirmedValueMinor: bigint | null;
  /** Why staff let it start before it was paid; null for every other contract. */
  activationOverrideReason: string | null;
  settledMinor: bigint;
  /** The due date of the open proforma. */
  dueAt: Date | null;
};

/** What is left to pay of the agreed value; nothing while no value is agreed. */
export function owedMinor(c: Pick<ContractFacts, "confirmedValueMinor" | "settledMinor">): bigint {
  const left = (c.confirmedValueMinor ?? 0n) - c.settledMinor;
  return left > 0n ? left : 0n;
}

/** Staff let students start before the money came, so it is owed whatever happens to the contract later. */
export const startedEarly = (c: Pick<ContractFacts, "activationOverrideReason">) =>
  c.activationOverrideReason !== null;

export function contractState(c: ContractFacts, now: Date): { label: string; tone: PillTone } {
  if (c.status === "CANCELLED") return { label: "cancelled", tone: "destructive" };
  const unpaid = owedMinor(c) > 0n;
  const late = c.dueAt !== null && c.dueAt < now;
  const due = c.dueAt && `${late ? "overdue since" : "payment due"} ${formatIstDate(c.dueAt)}`;

  if (c.status === "DRAFT") {
    if (c.confirmedValueMinor === null) return { label: "value not agreed yet", tone: "neutral" };
    return late
      ? { label: `waiting for payment, ${due}`, tone: "destructive" }
      : { label: "waiting for payment", tone: "distinction" };
  }
  const word = c.status === "ACTIVE" ? "active" : "ended";
  if (unpaid && startedEarly(c)) {
    return {
      label: `${word}, ${due ?? "not paid"}`,
      tone: late ? "destructive" : "distinction",
    };
  }
  return { label: word, tone: c.status === "ACTIVE" ? "success" : "neutral" };
}
