import type { OrgType } from "@/generated/prisma/enums";

/**
 * Tenant-type-driven vocabulary — one engine, two presentations.
 * Roles/data are identical across tenant types; only the words change.
 */
const LABELS: Record<
  OrgType,
  { member: string; members: string; instructor: string; org: string }
> = {
  CREATOR: { member: "Member", members: "Members", instructor: "Instructor", org: "Studio" },
  ENTERPRISE: {
    member: "Employee",
    members: "Employees",
    instructor: "Instructor",
    org: "Company",
  },
  UNIVERSITY: {
    member: "Student",
    members: "Students",
    instructor: "Instructor",
    org: "College",
  },
};

export function tenantLabels(type: OrgType) {
  return LABELS[type] ?? LABELS.CREATOR;
}
