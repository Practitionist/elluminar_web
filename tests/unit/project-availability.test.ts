import { describe, expect, it } from "vitest";

import { isProjectComingSoon, LIVE_DEFENSE_AVAILABLE } from "@/lib/commerce/project-availability";
import { toProjectCardData } from "@/lib/ui/catalog-card";

const project = (tier: "SPRINT" | "CAPSTONE" | "FLAGSHIP", defenseRequired = false) => ({
  tier,
  defenseRequired,
});

describe("a project that needs a live defense", () => {
  it("is coming soon until defenses exist", () => {
    // Turning the flag on needs the defense feature itself; delete this line in that change.
    expect(LIVE_DEFENSE_AVAILABLE).toBe(false);
    expect(isProjectComingSoon(project("CAPSTONE"))).toBe(true);
    expect(isProjectComingSoon(project("FLAGSHIP"))).toBe(true);
    expect(isProjectComingSoon(project("SPRINT", true))).toBe(true);
    expect(isProjectComingSoon(project("SPRINT"))).toBe(false);
  });

  it("is available when they do", () => {
    expect(isProjectComingSoon(project("CAPSTONE", true), true)).toBe(false);
  });

  it("says so on its card", () => {
    const card = (tier: "SPRINT" | "CAPSTONE") =>
      toProjectCardData({
        ...project(tier),
        organization: { slug: "org", displayName: "Org" },
        product: {
          title: "Project",
          slug: "project",
          prices: [{ amountMinor: 100n }],
          thumbnailAlt: null,
          thumbnailAsset: null,
        },
      });
    expect(card("CAPSTONE").comingSoon).toBe(true);
    expect(card("SPRINT").comingSoon).toBe(false);
  });
});
