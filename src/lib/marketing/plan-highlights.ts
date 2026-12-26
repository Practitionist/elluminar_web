import type { LearnerEntitlements } from "@/lib/validation/entitlements";

/**
 * The name a plan is shown by. A mentor is a person who reviews work, so the plan stored as "Mentor"
 * is shown as "Practice". Delete this once the seed and existing rows carry the new name.
 */
export const planDisplayName = (storedName: string) =>
  storedName === "Mentor" ? "Practice" : storedName;

/**
 * What a plan card may promise: only the entitlements the code honours today. Library access is
 * granted in `commerce/entitlements.ts`; the two discounts are applied in `commerce/totals.ts`.
 *
 * Cohort access, project credits, priority matching, hiring visibility, placement support and the
 * verified portfolio are columns on the plan that nothing acts on, so they are not listed even when
 * a plan row has them set. Add each here in the change that makes it work.
 */
export function planHighlights(code: string, ent: LearnerEntitlements): string[] {
  if (code === "FREE") {
    return [
      "Browse the full catalogue",
      "Buy any published course or project on its own",
      "Free preview lessons, where a course has them",
    ];
  }
  const items: string[] = [];
  if (ent.libraryAccess) items.push("All self-paced courses in the catalogue while subscribed");
  if (ent.capstoneDiscountBps > 0) {
    items.push(`${ent.capstoneDiscountBps / 100}% off Capstone projects`);
  }
  if (ent.alaCarteDiscountBps > 0) {
    items.push(`${ent.alaCarteDiscountBps / 100}% off single purchases`);
  }
  return items.length > 0 ? items : ["What this plan includes is announced at launch"];
}
