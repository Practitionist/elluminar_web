import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import { HOLDING_DISPUTE_SQL, HOLDING_DISPUTE_WHERE } from "@/lib/commerce/dispute-hold";

/** The hold is written twice, for Prisma and for SQL. This reads both and compares them on every row. */

type Row = {
  status: string;
  settledAt: string | null;
  staffReason: string | null;
  staffDecision: string | null;
};

const STATUSES = ["OPEN", "UNDER_REVIEW", "WON", "LOST", "CLOSED"];
const ROWS: Row[] = STATUSES.flatMap((status) =>
  [null, "2027-01-01"].flatMap((settledAt) =>
    [null, "AMOUNT_DIFFERS"].flatMap((staffReason) =>
      [null, "MONEY_KEPT"].map((staffDecision) => ({
        status,
        settledAt,
        staffReason,
        staffDecision,
      })),
    ),
  ),
);

/** The parts of a Prisma filter that the rule uses; anything else fails the test instead of passing it. */
function matches(where: Record<string, unknown>, row: Row): boolean {
  return Object.entries(where).every(([key, wanted]) => {
    if (key === "OR") return (wanted as Record<string, unknown>[]).some((w) => matches(w, row));
    if (!(key in row)) throw new Error(`the test does not know the field ${key}`);
    const value = row[key as keyof Row];
    if (wanted === null || typeof wanted === "string") return value === wanted;
    const filter = wanted as { in?: string[]; not?: null };
    if (filter.in) return value !== null && filter.in.includes(value);
    if ("not" in filter && filter.not === null) return value !== null;
    throw new Error(`the test does not know the filter ${JSON.stringify(wanted)}`);
  });
}

/** The SQL as a JavaScript condition. A construct it cannot translate leaves a syntax error behind. */
function sqlCondition(): (row: Row) => boolean {
  const columns: Record<string, keyof Row> = {
    status: "status",
    settled_at: "settledAt",
    staff_reason: "staffReason",
    staff_decision: "staffDecision",
  };
  const js = HOLDING_DISPUTE_SQL.sql
    .replace(/d\."(\w+)"/g, (_, column: string) => `row.${columns[column] ?? "?"}`)
    .replace(/(row\.\w+) IN \(([^)]*)\)/g, "[$2].includes($1)")
    .replace(/IS NOT NULL/g, "!== null")
    .replace(/IS NULL/g, "=== null")
    .replace(/\bAND\b/g, "&&")
    .replace(/\bOR\b/g, "||");
  return new Function("row", `return ${js.trim()}`) as (row: Row) => boolean;
}

describe("a dispute's hold", () => {
  it("is the same rule in both forms", () => {
    const inSql = sqlCondition();
    expect(ROWS).toHaveLength(40);
    for (const row of ROWS) {
      expect({ row, holds: inSql(row) }).toEqual({
        row,
        holds: matches(HOLDING_DISPUTE_WHERE, row),
      });
    }
  });

  it("holds the undecided, the unreversed and the stopped, and nothing once reversed or decided by staff", () => {
    const holds = (row: Partial<Row>) =>
      matches(HOLDING_DISPUTE_WHERE, {
        status: "OPEN",
        settledAt: null,
        staffReason: null,
        staffDecision: null,
        ...row,
      });
    expect(holds({})).toBe(true);
    expect(holds({ status: "LOST" })).toBe(true);
    expect(holds({ status: "WON" })).toBe(false);
    expect(holds({ status: "CLOSED", staffReason: "CLOSED_WITHOUT_RESULT" })).toBe(true);
    expect(holds({ status: "LOST", settledAt: "2027-01-01" })).toBe(false);
    // Reversed, then contradicted by a later event.
    expect(
      holds({ status: "LOST", settledAt: "2027-01-01", staffReason: "CHANGED_AFTER_DECISION" }),
    ).toBe(false);
    expect(
      holds({
        status: "CLOSED",
        staffReason: "CLOSED_WITHOUT_RESULT",
        staffDecision: "MONEY_KEPT",
      }),
    ).toBe(false);
  });
});
