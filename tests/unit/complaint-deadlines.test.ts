import { describe, expect, it } from "vitest";

import { complaintDeadlines, isUrgentComplaint } from "@/lib/complaints/deadlines";

const at = (iso: string) => new Date(iso);

describe("complaintDeadlines", () => {
  it("gives a consumer complaint 48 hours and one calendar month", () => {
    expect(complaintDeadlines("PURCHASE", at("2027-01-10T06:00:00Z"))).toEqual({
      acknowledgeBy: at("2027-01-12T06:00:00Z"),
      resolveBy: at("2027-02-10T06:00:00Z"),
    });
  });

  it("ends on the last day of a shorter month, never later", () => {
    const resolveBy = (iso: string) => complaintDeadlines("OTHER", at(iso)).resolveBy.toISOString();
    expect(resolveBy("2027-01-31T06:00:00Z")).toBe("2027-02-28T06:00:00.000Z");
    expect(resolveBy("2028-01-30T06:00:00Z")).toBe("2028-02-29T06:00:00.000Z");
    expect(resolveBy("2026-12-31T06:00:00Z")).toBe("2027-01-31T06:00:00.000Z");
  });

  it("counts the days in India", () => {
    // 20:00 UTC on 27 February is already the 28th in India.
    expect(complaintDeadlines("LEARNING", at("2027-02-27T20:00:00Z")).resolveBy).toEqual(
      at("2027-03-27T20:00:00Z"),
    );
    // 20:00 UTC on 30 January is the 31st in India, and February has 28 days.
    expect(complaintDeadlines("LEARNING", at("2027-01-30T20:00:00Z")).resolveBy).toEqual(
      at("2027-02-27T20:00:00Z"),
    );
  });

  it("gives hours for what should be taken down", () => {
    const from = at("2027-01-10T06:00:00Z");
    expect(complaintDeadlines("CONTENT", from)).toEqual({
      acknowledgeBy: at("2027-01-11T06:00:00Z"),
      resolveBy: at("2027-01-11T18:00:00Z"),
    });
    expect(complaintDeadlines("INTIMATE_OR_IMPERSONATION", from).resolveBy).toEqual(
      at("2027-01-10T08:00:00Z"),
    );
    expect(complaintDeadlines("LEGAL_ORDER", from).resolveBy).toEqual(at("2027-01-10T09:00:00Z"));
    expect(isUrgentComplaint("LEGAL_ORDER")).toBe(true);
    expect(isUrgentComplaint("CONTENT")).toBe(true);
    expect(isUrgentComplaint("PURCHASE")).toBe(false);
  });
});
