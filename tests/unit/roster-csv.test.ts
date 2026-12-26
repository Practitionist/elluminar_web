import { describe, expect, it } from "vitest";

import { csvEscape } from "@/lib/enterprise/reports";
import { parseRosterCsv } from "@/lib/enterprise/roster";

describe("parseRosterCsv", () => {
  it.each([
    ["LF", "\n"],
    ["CRLF", "\r\n"],
    ["a lone CR", "\r"],
  ])("splits lines ending in %s", (_name, eol) => {
    const csv = ["email,name", "a@example.test,A", "b@example.test,B", ""].join(eol);
    expect(parseRosterCsv(csv)).toEqual({
      rows: [
        { email: "a@example.test", name: "A" },
        { email: "b@example.test", name: "B" },
      ],
      rejects: [],
    });
  });

  it("reports duplicates and invalid addresses with their line", () => {
    const { rows, rejects } = parseRosterCsv("a@example.test\nA@example.test\nnot-an-email");
    expect(rows).toHaveLength(1);
    expect(rejects.map((r) => r.line)).toEqual([2, 3]);
  });
});

describe("csvEscape", () => {
  it("quotes a cell holding any line break, comma or quote", () => {
    expect(csvEscape("a\rb")).toBe('"a\rb"');
    expect(csvEscape("a\r\nb")).toBe('"a\r\nb"');
    expect(csvEscape("a\nb")).toBe('"a\nb"');
    expect(csvEscape("a,b")).toBe('"a,b"');
    expect(csvEscape('a"b')).toBe('"a""b"');
    expect(csvEscape("plain")).toBe("plain");
  });

  it("neutralises a formula, also after a carriage return", () => {
    expect(csvEscape("=1+1")).toBe("'=1+1");
    expect(csvEscape("\r=1+1")).toBe("\"'\r=1+1\"");
  });
});
