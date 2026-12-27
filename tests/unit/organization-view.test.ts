import { describe, expect, it } from "vitest";

import type { ProjectRunStatus } from "@/generated/prisma/enums";
import {
  activityLabel,
  courseView,
  projectResult,
  shownPerson,
} from "@/lib/enterprise/organization-view";
import type { AppealableVerdict } from "@/lib/learning/appeals";

const DAY = 86_400_000;
const now = new Date("2027-01-31T10:00:00Z");
const ago = (days: number) => new Date(now.getTime() - days * DAY);

const licence = { status: "ACTIVE" as const, endsAt: ago(-30) };
const seat = { status: "ACTIVATED" as const, licenseId: "licence", license: licence };
const paid = {
  licenseId: "licence",
  orderItem: null,
  license: licence,
  programEnrollment: { status: "IN_PROGRESS" as const, licenseSeat: seat },
};

const failed = (daysAgo: number, appeal: AppealableVerdict["appeal"] = null, answered = false) => ({
  ...paid,
  status: "FAILED" as const,
  projectReviews: [
    {
      decision: "FAIL" as const,
      completedAt: ago(daysAgo),
      appeal,
      projectRun: { userId: "student", orderItem: null },
      supersedesReview: answered ? { appeal: { status: "ACCEPTED" as const } } : null,
    },
  ],
});

describe("projectResult", () => {
  it.each<[ProjectRunStatus, string]>([
    ["PENDING_KICKOFF", "not started"],
    ["IN_PROGRESS", "in progress"],
    ["IN_REVIEW", "in progress"],
    ["CHANGES_REQUESTED", "in progress"],
    ["DEFENSE_PENDING", "in progress"],
    ["PASSED", "passed"],
    ["FAILED", "not completed"],
    ["WITHDRAWN", "not completed"],
    ["REFUNDED", "not completed"],
  ])("%s shows as %s", (status, shown) => {
    expect(projectResult({ ...paid, status, projectReviews: [] }, now)).toBe(shown);
  });

  it("a project that did not pass is in progress while it can be appealed or the appeal is open", () => {
    expect(projectResult(failed(13), now)).toBe("in progress");
    expect(projectResult(failed(15), now)).toBe("not completed");
    expect(projectResult(failed(40, { status: "OPEN" }), now)).toBe("in progress");
    expect(projectResult(failed(3, { status: "DECLINED" }), now)).toBe("not completed");
    // The result of an appeal is final.
    expect(projectResult(failed(3, null, true), now)).toBe("not completed");
  });
});

describe("projectResult once what paid for the project has ended", () => {
  it.each([
    ["the seat", { programEnrollment: { ...paid.programEnrollment, licenseSeat: { ...seat, status: "REVOKED" as const } } }],
    ["the licence", { license: { ...paid.license, status: "EXPIRED" as const } }],
    // The daily job has not come round yet.
    ["the licence's time", { license: { ...paid.license, endsAt: ago(0.1) } }],
  ])("%s: a failed project looks like every other that was not passed", (_what, ended) => {
    const of = (status: ProjectRunStatus) =>
      projectResult({ ...paid, ...ended, status, projectReviews: [] }, now);
    expect(projectResult({ ...failed(1), ...ended }, now)).toBe("not completed");
    expect(projectResult({ ...failed(1, { status: "OPEN" }), ...ended }, now)).toBe("not completed");
    expect([of("PENDING_KICKOFF"), of("IN_PROGRESS"), of("WITHDRAWN")]).toEqual(
      Array(3).fill("not completed"),
    );
    expect(of("PASSED")).toBe("passed");
  });
});

describe("projectResult after the student moved to another licence", () => {
  const moved = (over: Partial<typeof licence> = {}) => ({
    license: { ...licence, endsAt: ago(1) },
    programEnrollment: {
      ...paid.programEnrollment,
      licenseSeat: { ...seat, licenseId: "renewed", license: { ...licence, ...over } },
    },
  });

  it("a failed project is in progress while it can be appealed, as before", () => {
    expect(projectResult({ ...failed(13), ...moved() }, now)).toBe("in progress");
    expect(projectResult({ ...failed(15), ...moved() }, now)).toBe("not completed");
    expect(projectResult({ ...failed(3), ...moved({ endsAt: ago(1) }) }, now)).toBe("not completed");
  });
});

describe("activityLabel", () => {
  it("names a week, a month or nothing", () => {
    expect(activityLabel(ago(6), now)).toBe("active this week");
    expect(activityLabel(ago(8), now)).toBe("active this month");
    expect(activityLabel(ago(31), now)).toBe("not active");
    expect(activityLabel(null, now)).toBe("not active");
  });
});

describe("courseView", () => {
  const live = { startsAt: ago(50), expiresAt: null, revokedAt: null };
  const ended = { ...live, revokedAt: ago(20) };
  const course = { completedAt: null, progressBps: 4000, lastActivityAt: ago(2) };

  it("shows progress while its own access is open", () => {
    expect(courseView(course, [ended, live], now)).toEqual({
      live: true,
      completed: false,
      percent: 40,
      activity: "active this week",
    });
  });

  it("shows nothing of what was done after its own access ended, by date or by revoking", () => {
    expect(courseView(course, [ended], now)).toBeNull();
    expect(courseView(course, [{ ...live, expiresAt: ago(20) }], now)).toBeNull();
    expect(courseView({ ...course, completedAt: ago(5) }, [ended], now)).toBeNull();
    expect(courseView(course, [], now)).toBeNull();
  });

  it("keeps what was reached before that", () => {
    expect(courseView({ ...course, lastActivityAt: ago(21) }, [ended], now)).toMatchObject({
      live: false,
      percent: 40,
      activity: "not active",
    });
    expect(courseView({ ...course, completedAt: ago(25) }, [ended], now)).toMatchObject({
      completed: true,
      percent: 100,
    });
  });
});

describe("shownPerson", () => {
  const user = { name: "Asha New", email: "asha@home.test" };
  it("is the person of today while they are in it, and of the day they left after that", () => {
    expect(shownPerson({ ...user, memberships: [] })).toEqual(user);
    expect(shownPerson({ ...user, memberships: [{ leftName: null, leftEmail: null }] })).toEqual(user);
    expect(
      shownPerson({ ...user, memberships: [{ leftName: "Asha", leftEmail: "asha@college.test" }] }),
    ).toEqual({ name: "Asha", email: "asha@college.test" });
  });
});
