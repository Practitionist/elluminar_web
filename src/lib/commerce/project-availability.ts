import type { ProjectTier } from "@/generated/prisma/enums";
import { hasDefense } from "@/lib/commerce/mentor-fees";

/**
 * Whether projects that end with a live defense are on sale. While this is false they are shown as "Coming soon" and nobody
 * can start a new run of one. The defense itself works either way (`src/actions/defense.ts`), so runs that already exist
 * carry on. Setting it to true is the owner's decision; the public words that say "planned" change with it.
 */
export const LIVE_DEFENSE_AVAILABLE: boolean = false;

/** What a buyer, a member or an organization reads when they try to get one of these projects. */
export const PROJECT_COMING_SOON_MESSAGE =
  "This project is coming soon. It ends with a live defense call, which isn't available yet.";

/** Every path that starts a run (cart, checkout, credit pool, programme) asks this first. */
export function isProjectComingSoon(
  project: { tier: ProjectTier; defenseRequired: boolean },
  defenseAvailable = LIVE_DEFENSE_AVAILABLE,
): boolean {
  return !defenseAvailable && hasDefense(project);
}
