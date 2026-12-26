import { describe, expect, it } from "vitest";

import { newKickoffBlocker } from "@/lib/learning/kickoff";

const NOW = new Date("2027-01-10T00:00:00Z");
const at = (day: string) => new Date(`2027-01-${day}T00:00:00Z`);

describe("newKickoffBlocker", () => {
  it("only lets a kickoff move later than the learner was told", () => {
    expect(newKickoffBlocker(at("20"), at("15"), NOW)).toBeNull();
    expect(newKickoffBlocker(at("15"), at("15"), NOW)).toBeNull();
    expect(newKickoffBlocker(at("14"), at("15"), NOW)).toContain("only move later");
  });

  it("needs a future time, also when an old one has passed", () => {
    expect(newKickoffBlocker(at("09"), at("08"), NOW)).toContain("future");
    expect(newKickoffBlocker(at("11"), at("08"), NOW)).toBeNull();
    expect(newKickoffBlocker(at("11"), null, NOW)).toBeNull();
  });
});
