import { describe, expect, it } from "vitest";

import { classState } from "@/lib/learning/live-class";

const at = (time: string) => new Date(`2027-01-12T${time}Z`);
const session = { status: "SCHEDULED", scheduledStartAt: at("10:00:00"), scheduledEndAt: at("11:00:00") };

describe("classState", () => {
  it("opens 15 minutes before the start and stays open until the end", () => {
    expect(classState(session, at("09:44:59"))).toBe("upcoming");
    expect(classState(session, at("09:45:00"))).toBe("open");
    expect(classState(session, at("10:59:59"))).toBe("open");
    expect(classState(session, at("11:00:00"))).toBe("ended");
  });

  it("keeps a cancelled or ended class closed at any time", () => {
    expect(classState({ ...session, status: "CANCELLED" }, at("10:30:00"))).toBe("cancelled");
    expect(classState({ ...session, status: "ENDED" }, at("10:30:00"))).toBe("ended");
  });
});
