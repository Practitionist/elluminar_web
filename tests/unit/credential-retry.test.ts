import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  issue: vi.fn(),
  findEnrollments: vi.fn(),
  reissue: vi.fn(),
  notify: vi.fn(async () => 1),
  captureException: vi.fn(),
}));
vi.mock("@sentry/nextjs", () => ({ captureException: mocks.captureException }));
vi.mock("@/lib/db", () => ({
  db: { projectRun: { findMany: mocks.findMany }, enrollment: { findMany: mocks.findEnrollments } },
}));
vi.mock("@/lib/credentials/issue", () => ({
  issueProjectCredential: mocks.issue,
  reissueCourseCredentialAfterRepurchase: mocks.reissue,
}));
vi.mock("@/lib/observability/staff-notice", () => ({ notifyStaffDaily: mocks.notify }));

import { issueMissingProjectCredentials, restoreCourseCredentials } from "@/lib/credentials/retry";

const NOW = new Date("2027-01-20T10:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

beforeEach(() => vi.clearAllMocks());

describe("passed projects without a credential", () => {
  it("one that fails does not stop the next, and a first failure is not yet a staff matter", async () => {
    mocks.findMany.mockResolvedValue([
      { id: "a", completedAt: hoursAgo(2) },
      { id: "b", completedAt: hoursAgo(1) },
    ]);
    mocks.issue.mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce({ id: "c1" });
    expect(await issueMissingProjectCredentials(NOW)).toEqual({
      projectCredentialsIssued: 1,
      projectCredentialsFailing: 0,
    });
    expect(mocks.captureException).toHaveBeenCalledOnce();
    expect(mocks.notify).not.toHaveBeenCalled();
  });

  it("staff are told when one is still missing after a day", async () => {
    mocks.findMany.mockResolvedValue([{ id: "a", completedAt: hoursAgo(30) }]);
    mocks.issue.mockRejectedValue(new Error("down"));
    expect((await issueMissingProjectCredentials(NOW)).projectCredentialsFailing).toBe(1);
    expect(mocks.captureException).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ level: "error" }),
    );
    expect(mocks.notify).toHaveBeenCalledOnce();
  });
});

describe("certificates lost to a refund, after enrolling again", () => {
  it("one that fails is reported and does not stop the next", async () => {
    mocks.findEnrollments.mockResolvedValue([{ id: "a" }, { id: "b" }]);
    mocks.reissue.mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce({ id: "c1" });
    expect(await restoreCourseCredentials(NOW)).toEqual({
      courseCredentialsRestored: 1,
      courseCredentialsFailing: 1,
    });
    expect(mocks.captureException).toHaveBeenCalledOnce();
  });
});
