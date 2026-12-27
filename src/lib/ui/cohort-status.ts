import type { PillTone } from "@/components/shared";
import type { CohortStatus } from "@/generated/prisma/enums";
import { type CohortSeatState, cohortSaleBlocker, cohortStatusAt } from "@/lib/commerce/cohort-seats";

const LABELS: Record<CohortStatus, { label: string; tone: PillTone }> = {
  DRAFT: { label: "draft", tone: "neutral" },
  OPEN: { label: "open", tone: "success" },
  RUNNING: { label: "running", tone: "info" },
  COMPLETED: { label: "completed", tone: "neutral" },
  CANCELLED: { label: "cancelled", tone: "destructive" },
};

/** The state of a cohort as its studio reads it, from the same rule that sells its seats. */
export function cohortLabel(
  cohort: Pick<CohortSeatState, "status" | "startsAt" | "enrollmentClosesAt"> & { endsAt: Date | null },
  now = new Date(),
) {
  const status = cohortStatusAt(cohort, now);
  return status === "OPEN" && cohortSaleBlocker({ ...cohort, now })
    ? { label: "joining closed", tone: "neutral" as const }
    : LABELS[status];
}
