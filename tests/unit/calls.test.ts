import { describe, expect, it } from "vitest";

import type { CallOutcome } from "@/generated/prisma/enums";
import { callsWith, currentCall, inOrder, plannedCall } from "@/lib/learning/calls";
import { promisedKickoffAt } from "@/lib/learning/kickoff";

const at = (day: number) => new Date(Date.UTC(2027, 2, day, 5));

/** A chain of calls, one a day from 3 March, each after the one before. */
const chain = (...outcomes: Array<CallOutcome | null>) =>
  outcomes.map((outcome, i) => ({
    id: `call-${i}`,
    replacesSessionId: i === 0 ? null : `call-${i - 1}`,
    outcome,
    scheduledStartAt: at(3 + i),
  }));

describe("the calls of a project", () => {
  it("are read in the order in which they were planned, however they come", () => {
    const calls = chain("MOVED", "MENTOR_ABSENT", "HELD");
    expect(inOrder([calls[2]!, calls[0]!, calls[1]!])).toEqual(calls);
    expect(inOrder([])).toEqual([]);
  });

  it("have one that counts: the planned one, or else the last report", () => {
    expect(currentCall(chain("MENTOR_ABSENT", null))).toMatchObject({ id: "call-1" });
    expect(currentCall(chain("MENTOR_ABSENT", "MENTOR_ABSENT", "CANCELLED"))).toMatchObject({ id: "call-1" });
    expect(currentCall(chain("MOVED", "CANCELLED"))).toBeUndefined();
    expect(plannedCall(chain("MENTOR_ABSENT"))).toBeUndefined();
    expect(callsWith(chain("MENTOR_ABSENT", "MOVED", "MENTOR_ABSENT", null), "MENTOR_ABSENT")).toHaveLength(2);
  });

  it("remember the time of a cancelled kickoff, so a new one is never earlier", () => {
    const calls = chain("MOVED", "CANCELLED");
    expect(promisedKickoffAt({ mentorKickoffAt: null }, calls)).toEqual(at(4));
    expect(promisedKickoffAt({ mentorKickoffAt: at(9) }, calls)).toEqual(at(9));
    expect(promisedKickoffAt({ mentorKickoffAt: null }, [])).toBeNull();
  });
});
