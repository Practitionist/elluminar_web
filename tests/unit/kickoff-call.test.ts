import { describe, expect, it } from "vitest";

import { kickoffState, outcomeBlocker } from "@/lib/learning/kickoff-call";

const at = (time: string) => new Date(`2027-01-12T${time}Z`);
const run = { mentorKickoffAt: at("10:00:00") };

describe("kickoffState", () => {
  it("opens 15 minutes before the start and closes an hour after it", () => {
    expect(kickoffState(run, at("09:44:59"))).toBe("upcoming");
    expect(kickoffState(run, at("09:45:00"))).toBe("open");
    expect(kickoffState(run, at("10:59:59"))).toBe("open");
    expect(kickoffState(run, at("11:00:00"))).toBe("over");
  });

  it("is unscheduled without a time", () => {
    expect(kickoffState({ mentorKickoffAt: null }, at("10:00:00"))).toBe("unscheduled");
  });
});

describe("outcomeBlocker", () => {
  const held = { ...run, beforeKickoff: false };

  it("waits for the kickoff, and 15 minutes more for an absent student", () => {
    expect(outcomeBlocker({ ...run, beforeKickoff: true }, "HELD", at("09:59:00"))).toContain("time has come");
    expect(outcomeBlocker(held, "HELD", at("10:01:00"))).toBeNull();
    expect(outcomeBlocker(held, "MENTOR_ABSENT", at("10:01:00"))).toBeNull();
    expect(outcomeBlocker(held, "STUDENT_ABSENT", at("10:14:59"))).toContain("Wait 15 minutes");
    expect(outcomeBlocker(held, "STUDENT_ABSENT", at("10:15:00"))).toBeNull();
  });
});
