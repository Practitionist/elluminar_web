import type { ProjectTier } from "@/generated/prisma/enums";
import { hasDefense } from "@/lib/commerce/mentor-fees";

/**
 * Whether a mentor can hold and record a live defense. While this is false, a project that needs one
 * is shown as "Coming soon" and nobody can start a new run of it: its credential could never be
 * issued. Runs that already exist carry on. Set it to true in the pull request that builds defenses.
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
