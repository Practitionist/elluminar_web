import { describe, expect, it } from "vitest";

import {
  vacancyDays,
  vacancyIsOverdue,
  vacantSince,
  type RunState,
  dueDateAfterReopening,
  failNotAllowedReason,
  workNotOpenReason,
} from "@/lib/learning/project-runs";
import {
  dueDateAfterReplacement,
  mentorBlocker,
  vacancyOptionText,
} from "@/lib/learning/mentor-assignments";

const DAY = 86_400_000;
const NOW = new Date("2027-01-20T10:00:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY);

const mentor = (unassignedAt: Date | null = null) => ({ role: "PRIMARY" as const, unassignedAt });
const run = (over: Partial<RunState> = {}): RunState => ({
  status: "IN_PROGRESS",
  mentorKickoffAt: daysAgo(20),
  kickoffOutcome: null,
  mentorMissedKickoffAt: null,
  studentMissedKickoffAt: null,
  startedAt: daysAgo(25),
  mentorAssignments: [mentor()],
  ...over,
});

describe("vacantSince", () => {
  it("is null while a primary mentor is assigned, and before the first one", () => {
    expect(vacantSince(run({ mentorAssignments: [mentor(daysAgo(5)), mentor()] }))).toBeNull();
    expect(vacantSince(run({ status: "PENDING_KICKOFF", mentorAssignments: [] }))).toBeNull();
  });

  it("is when the last primary mentor left; another role does not fill the place", () => {
    const vacant = run({
      mentorAssignments: [
        mentor(daysAgo(9)),
        mentor(daysAgo(3)),
        { role: "SHADOW", unassignedAt: null },
      ],
    });
    expect(vacantSince(vacant)).toEqual(daysAgo(3));
  });

  it("is null once the run is over", () => {
    for (const status of ["PASSED", "FAILED", "WITHDRAWN", "REFUNDED"] as const) {
      expect(vacantSince(run({ status, mentorAssignments: [mentor(daysAgo(9))] }))).toBeNull();
    }
  });
});

describe("dueDateAfterReopening", () => {
  const inDays = (days: number) => daysAgo(-days);

  it("gives at least 14 days, also to a run that was long overdue or had no due date", () => {
    const completedAt = daysAgo(3);
    expect(dueDateAfterReopening({ dueAt: daysAgo(30), completedAt }, NOW)).toEqual(inDays(14));
    expect(dueDateAfterReopening({ dueAt: null, completedAt }, NOW)).toEqual(inDays(14));
    expect(dueDateAfterReopening({ dueAt: inDays(13), completedAt: NOW }, NOW)).toEqual(inDays(14));
  });

  it("keeps a later date, moved by the days since the verdict", () => {
    const run = { dueAt: inDays(20), completedAt: daysAgo(3) };
    expect(dueDateAfterReopening(run, NOW)).toEqual(inDays(23));
  });
});

describe("the due date after a new mentor takes over", () => {
  it("moves by the whole days without a mentor, rounded up", () => {
    expect(vacancyDays(daysAgo(2.25), NOW)).toBe(3);
    expect(vacancyDays(NOW, NOW)).toBe(0);
    expect(
      dueDateAfterReplacement({
        dueAt: NOW,
        vacancyDays: 3,
        newKickoffAt: null,
        durationWeeksMax: 2,
      }),
    ).toEqual(daysAgo(-3));
  });

  it("gives the full duration again when the kickoff is rescheduled, and never less than before", () => {
    const base = { vacancyDays: 0, durationWeeksMax: 2 };
    expect(
      dueDateAfterReplacement({ ...base, dueAt: daysAgo(-10), newKickoffAt: daysAgo(-1) }),
    ).toEqual(daysAgo(-15));
    expect(
      dueDateAfterReplacement({ ...base, dueAt: daysAgo(-30), newKickoffAt: daysAgo(-1) }),
    ).toEqual(daysAgo(-30));
  });
});

describe("mentorBlocker", () => {
  const candidate = {
    userId: "mentor",
    status: "ACTIVE" as const,
    level: "SENIOR" as const,
    maxActiveRuns: 2,
    user: { banned: false, banExpires: null as Date | null },
  };
  const check = (over: {
    mentor?: Partial<Omit<typeof candidate, "status">> & { status?: "ACTIVE" | "SUSPENDED" };
    activeRuns?: number;
    level?: "ASSOCIATE" | "SENIOR" | "PRINCIPAL" | null;
  }) =>
    mentorBlocker({
      mentor: { ...candidate, ...over.mentor },
      activeRuns: over.activeRuns ?? 0,
      run: { userId: "learner", requestedMentorLevel: over.level ?? null },
    });

  it("accepts a mentor at or above the level paid for", () => {
    expect(check({ level: "ASSOCIATE" })).toBeNull();
    expect(check({ level: "SENIOR" })).toBeNull();
    expect(check({ level: "PRINCIPAL" })).toContain("principal");
  });

  it("refuses the learner, a suspended mentor and a full one", () => {
    expect(check({ mentor: { userId: "learner" } })).toContain("their own project");
    expect(check({ mentor: { status: "SUSPENDED" } })).toBe("Mentor not available.");
    expect(check({ mentor: { user: { banned: true, banExpires: null } } })).toContain("blocked");
    expect(check({ mentor: { user: { banned: true, banExpires: new Date(0) } } })).toBeNull();
    expect(check({ activeRuns: 1 })).toBeNull();
    expect(check({ activeRuns: 2 })).toBe("Mentor is at capacity.");
  });
});

describe("what the learner is told while there is no mentor", () => {
  const text = (since: Date, paid: boolean, beforeKickoff = false) =>
    vacancyOptionText({ paid, beforeKickoff, since, now: NOW });

  it("names the day the option opens, then says it is open", () => {
    expect(text(daysAgo(2), true)).toContain("25 Jan 2027");
    expect(vacancyIsOverdue(daysAgo(8), NOW)).toBe(true);
    expect(text(daysAgo(8), true)).toContain("You can now ask for a full refund");
  });

  it("never offers money for a run nobody paid for", () => {
    expect(text(daysAgo(2), false)).not.toContain("refund");
    expect(text(daysAgo(8), false)).not.toContain("refund");
    expect(text(daysAgo(8), false, true)).not.toContain("refund");
  });
});

describe("when work can be handed in and judged", () => {
  // 04:30 UTC is 10:00 in India, on every server.
  const kickoff = new Date("2027-01-12T04:30:00Z");
  const before = new Date("2027-01-05T04:30:00Z");

  it("is from the kickoff time on, which it names in Indian time", () => {
    const early = workNotOpenReason(run({ mentorKickoffAt: kickoff }), new Date(kickoff.getTime() - 1));
    expect(early).toMatch(/12 Jan 2027.*10:00.*IST/);
    expect(workNotOpenReason(run({ mentorKickoffAt: kickoff }), kickoff)).toBeNull();
  });

  it("is never while no kickoff is scheduled", () => {
    expect(workNotOpenReason(run({ mentorKickoffAt: null }), NOW)).toContain("isn't scheduled");
  });

  it("a FAIL needs every step the mentor marks done, or a due date that passed", () => {
    const stepsLeft = ["Load test"];
    expect(failNotAllowedReason({ dueAt: kickoff, stepsLeft }, before)).toMatch(
      /Load test.*12 Jan 2027/,
    );
    expect(failNotAllowedReason({ dueAt: null, stepsLeft }, before)).toContain("Load test");
    expect(failNotAllowedReason({ dueAt: kickoff, stepsLeft: [] }, before)).toBeNull();
    // The student is shown a day, so the whole day is theirs: until midnight in India.
    const midnight = new Date("2027-01-12T18:30:00Z");
    const lastMoment = new Date(midnight.getTime() - 1);
    expect(failNotAllowedReason({ dueAt: kickoff, stepsLeft }, lastMoment)).toContain("Load test");
    expect(failNotAllowedReason({ dueAt: kickoff, stepsLeft }, midnight)).toBeNull();
  });

  it("closes again after the mentor missed the kickoff, until a new one is held", () => {
    const missed = { mentorKickoffAt: kickoff, kickoffOutcome: "MENTOR_ABSENT" as const };
    expect(workNotOpenReason(run(missed), NOW)).toContain("mentor missed");
    const again = { mentorKickoffAt: daysAgo(1), mentorMissedKickoffAt: kickoff };
    expect(workNotOpenReason(run(again), NOW)).toContain("mentor missed");
    expect(workNotOpenReason(run({ ...again, kickoffOutcome: "HELD" }), NOW)).toBeNull();
  });

  it("stays open while a student who missed the kickoff waits for their free new one", () => {
    const free = run({ mentorKickoffAt: daysAgo(-3), studentMissedKickoffAt: kickoff });
    expect(workNotOpenReason(free, NOW)).toBeNull();
    expect(workNotOpenReason({ ...free, mentorKickoffAt: null }, NOW)).toBeNull();
  });
});
