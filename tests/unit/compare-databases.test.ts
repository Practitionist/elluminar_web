import { describe, expect, it } from "vitest";

import {
  compareDescriptions,
  describeDatabase,
  type Description,
  missingKinds,
  type Query,
  rowFacts,
} from "../../scripts/ci/compare-databases.mjs";

/**
 * The comparison itself. That Postgres' catalogs really show each kind of change is tested against a database in
 * tests/integration/compare-databases.test.ts.
 */

const FACTS: Record<string, string> = {
  "schema public": "owner ci\naccess: ci CREATE+USAGE",
  "extension plpgsql": "version 1.0 in schema pg_catalog",
  "enum public.Role": "values: USER, STAFF\nowner ci\naccess: PUBLIC USAGE, ci USAGE",
  "table public.orders": "kind r\nowner ci\nrow security t, forced f\naccess: ci SELECT\nview: no",
  "column public.orders.total": "bigint, not null, default none\ngenerated no, identity no",
  "constraint public.orders.orders_total": "CHECK ((total >= 0))\ndeferrable f, validated t",
  "index public.orders_key": "CREATE UNIQUE INDEX orders_key ON public.orders USING btree (id)",
  "function public.guard()": "owner ci\naccess: ci EXECUTE\nBEGIN\n  RETURN NEW;\nEND",
  "trigger public.orders.orders_guard": "CREATE TRIGGER orders_guard …\nenabled O",
  "policy public.orders.own": "for r, permissive t, to PUBLIC",
  "sequence public.numbers": "bigint from 1 to 9, start 1",
  "default access for ci, schema public, type r": "ci SELECT",
  "comment table orders": "What was bought",
  "object type money_code": "exists",
  "rows of public.feature_flags": '{"id":"(made up)","key":"class-recordings"}',
};
const base: Description = { facts: FACTS, columnOrder: { "public.orders": "id, total" } };
const changed = (facts: Record<string, string>): Description => ({ ...base, facts });

describe("compareDescriptions", () => {
  it("finds nothing between two equal databases", () => {
    expect(compareDescriptions(base, structuredClone(base))).toEqual({
      differences: [],
      reordered: [],
    });
  });

  it.each(Object.keys(FACTS))("notices %s when it is lost, new or different", (name) => {
    const { [name]: fact, ...without } = FACTS;
    const [lost] = compareDescriptions(base, changed(without)).differences;
    expect(lost).toContain(`MISSING ${name}\n    - `);
    const [added] = compareDescriptions(changed(without), base).differences;
    expect(added).toContain(`NEW ${name}\n    + `);
    const { differences } = compareDescriptions(base, changed({ ...FACTS, [name]: `${fact} x` }));
    expect(differences).toHaveLength(1);
    expect(differences[0]).toContain(`CHANGED ${name}\n    - `);
  });

  it("sees another name as one thing lost and one new", () => {
    const { "trigger public.orders.orders_guard": fact, ...rest } = FACTS;
    const renamed = changed({ ...rest, "trigger public.orders.guard": fact! });
    expect(compareDescriptions(base, renamed).differences.map((d) => d.split("\n")[0])).toEqual([
      "NEW trigger public.orders.guard",
      "MISSING trigger public.orders.orders_guard",
    ]);
  });

  it("shows only the lines of a function that differ", () => {
    const name = "function public.guard()";
    const after = changed({ ...FACTS, [name]: FACTS[name]!.replace("RETURN NEW", "RETURN OLD") });
    expect(compareDescriptions(base, after).differences).toEqual([
      `CHANGED ${name}\n    -   RETURN NEW;\n    +   RETURN OLD;`,
    ]);
  });

  it("does not hide lines that only changed places", () => {
    const name = "function public.guard()";
    const lines = FACTS[name]!.split("\n");
    const after = changed({ ...FACTS, [name]: [...lines.slice(1), lines[0]].join("\n") });
    expect(compareDescriptions(base, after).differences[0]).toContain("another order");
  });

  it("reports the order of columns apart from the differences", () => {
    const after = { ...base, columnOrder: { "public.orders": "total, id" } };
    expect(compareDescriptions(base, after)).toEqual({
      differences: [],
      reordered: ["public.orders"],
    });
  });
});

describe("rowFacts", () => {
  const row = { id: "1", key: "b", enabled: false, at: "2027-01-01" };
  const madeUp = new Set(["id", "at"]);

  it("ignores made-up ids, times and the order of rows and columns, and nothing else", () => {
    const [other, second] = [
      { at: "2028", enabled: false, key: "b", id: "2" },
      { ...row, key: "a" },
    ];
    expect(rowFacts([row, second], madeUp)).toBe(rowFacts([second, other], madeUp));
    expect(rowFacts([row], madeUp)).not.toBe(rowFacts([{ ...row, enabled: true }], madeUp));
    expect(rowFacts([row], madeUp)).not.toBe(rowFacts([{ ...row, at: null }], madeUp));
    expect(rowFacts([row], madeUp)).not.toBe(rowFacts([row, row], madeUp));
  });
});

describe("describeDatabase", () => {
  const tables =
    (rows: Array<{ schema: string; table: string }>): Query =>
    async (sql) => {
      if (sql.includes('"madeUp"'))
        return rows.map((r) => ({ ...r, columns: "id", madeUp: ["id"] }));
      if (sql.includes("to_jsonb")) return [{ row: { id: "x" } }];
      return [];
    };

  it("reads the rows of every table except Prisma's own history", async () => {
    const found = await describeDatabase(
      tables([
        { schema: "public", table: "flags" },
        { schema: "public", table: "_prisma_migrations" },
      ]),
    );
    expect(found.facts).toEqual({ "rows of public.flags": '{"id":"(made up)"}' });
    expect(Object.keys(found.columnOrder)).toEqual(["public.flags", "public._prisma_migrations"]);
  });

  it("refuses two things under one name instead of comparing one of them", async () => {
    const twice: Query = async (sql) =>
      sql.includes("FROM pg_trigger")
        ? [
            { name: "a", fact: "1" },
            { name: "a", fact: "2" },
          ]
        : [];
    await expect(describeDatabase(twice)).rejects.toThrow('"trigger a"');
  });

  it("says what an empty database lacks, so two empty ones never pass", () => {
    expect(missingKinds({ facts: {}, columnOrder: {} })).toContain("trigger");
    expect(missingKinds(base)).toEqual([]);
  });
});
