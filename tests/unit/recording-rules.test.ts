import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ host: null as object | null, flag: null as { enabled: boolean } | null }));
vi.mock("@/lib/video", () => ({ getVideoHost: () => state.host }));
vi.mock("@/lib/db", () => ({ db: { featureFlag: { findUnique: async () => state.flag } } }));

import { CLASS_RECORDING_NOTICE, RECORDING_KEEP_DAYS } from "@/lib/consent/notices";
import { isRecordingShown, recordingKeptUntil, recordingsOn } from "@/lib/learning/recording-rules";

const at = (day: string) => new Date(`${day}T10:00:00Z`);

describe("recordings of classes", () => {
  beforeEach(() => {
    state.host = {};
    state.flag = { enabled: true };
  });

  it("are off without the switch, with it off, or without a video host", async () => {
    expect(await recordingsOn()).toBe(true);
    state.host = null;
    expect(await recordingsOn()).toBe(false);
    state.host = {};
    state.flag = { enabled: false };
    expect(await recordingsOn()).toBe(false);
    state.flag = null;
    expect(await recordingsOn()).toBe(false);
  });

  it("are kept from the end of the cohort, or of a class that is later or has none", () => {
    const kept = (endsAt: Date | null) =>
      recordingKeptUntil({ scheduledEndAt: at("2027-01-10"), cohort: { endsAt } });
    expect(kept(at("2027-02-01"))).toEqual(at("2027-05-02"));
    expect(kept(null)).toEqual(at("2027-04-10"));
    expect(kept(at("2027-01-05"))).toEqual(at("2027-04-10"));
  });

  it("are hidden by a no that came after the check, and not by one before it", () => {
    const session = {
      scheduledEndAt: at("2027-01-10"),
      cohort: null,
      recordingVideoAssetId: "v",
      recordingCheckedAt: at("2027-01-12"),
    };
    const now = at("2027-01-20");
    const no = (day: string) => [{ recordedAt: at(day) }];
    expect(isRecordingShown(session, no("2027-01-10"), now)).toBe(true);
    expect(isRecordingShown(session, no("2027-01-12"), now)).toBe(false);
    expect(isRecordingShown(session, no("2027-01-15"), now)).toBe(false);
    expect(isRecordingShown({ ...session, recordingCheckedAt: null }, [], now)).toBe(false);
    expect(isRecordingShown({ ...session, recordingVideoAssetId: null }, [], now)).toBe(false);
    expect(isRecordingShown(session, [], at("2027-04-11"))).toBe(false);
  });

  it("the notice names the same number of days as the rule", () => {
    expect(CLASS_RECORDING_NOTICE).toContain(`${RECORDING_KEEP_DAYS} days`);
  });
});
