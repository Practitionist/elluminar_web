import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  hasOrganizationNotice,
  ORGANIZATION_NOTICE,
  ORGANIZATION_NOTICE_BODY,
} from "@/lib/consent/organization-notice";

describe("the notice of what a college or company can see", () => {
  it("is recorded with every line people read", () => {
    const { sees, hidden, ifNot, leaving } = ORGANIZATION_NOTICE;
    for (const line of [...sees, ...hidden, ifNot, leaving]) {
      expect(ORGANIZATION_NOTICE_BODY).toContain(line);
    }
  });

  it("is for colleges and companies, not for an author's studio", () => {
    expect(hasOrganizationNotice("UNIVERSITY")).toBe(true);
    expect(hasOrganizationNotice("ENTERPRISE")).toBe(true);
    expect(hasOrganizationNotice("CREATOR")).toBe(false);
  });

  /**
   * The files an organization downloads. A new column shows it something new about a person: write it
   * into the notice and the privacy page first, then change this list.
   */
  it("was written for exactly these report columns", () => {
    const source = readFileSync("src/lib/enterprise/reports.ts", "utf8");
    const headers = [...source.matchAll(/toCsv\(\s*\[([^\]]*)\]/g)].map((m) =>
      [...m[1]!.matchAll(/"([^"]+)"/g)].map((h) => h[1]),
    );
    expect(headers).toEqual([
      ["Student", "Email", "Program", "Cohort", "Status", "Completed at", "Items detail"],
      ["Student", "Email", "Course", "Source", "Progress %", "Last activity", "Status"],
    ]);
  });
});
