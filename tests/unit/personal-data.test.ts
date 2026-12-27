import { describe, expect, it } from "vitest";

import { TABLE_RULES } from "@/lib/privacy/personal-data";

import { readSchema } from "../support/schema-columns";

const schema = readSchema();
const sorted = (columns: Iterable<string>) => [...columns].sort();

describe("the list of what happens to personal data", () => {
  it("knows every table", () => {
    expect(schema.length).toBeGreaterThan(100);
    expect(sorted(Object.keys(TABLE_RULES))).toEqual(sorted(schema.map((m) => m.model)));
  });

  it.each(schema.map((m) => [m.model, m] as const))("decides about every column of %s", (model, { texts, people }) => {
    const { rows, emptied = [], mayHold = [], other = [], ...rule } = TABLE_RULES[model]!;
    // A new column fails here: say in src/lib/privacy/personal-data.ts what becomes of it when the person is erased.
    expect(sorted(rule.people ?? []), "columns that point to a person").toEqual(people);
    expect(sorted([...emptied, ...mayHold, ...other]), "columns that hold text").toEqual(sorted(texts.keys()));

    if (rows === "NOBODY") expect(people).toEqual([]);
    else expect([rule.copy, rule.notCopied].filter(Boolean), "in the person's copy, or why not").toHaveLength(1);
    if (emptied.length > 0) expect(rows).toBe("EMPTIED");
  });

  it("notices a new pointer to a person and a new text column", () => {
    const orders = schema.find((m) => m.model === "Order")!;
    expect(orders.people).toEqual(["userId"]);
    expect(orders.texts.get("billingEmail")).toBe("billing_email");
    // Through an organization's membership, and of an optional relation.
    expect(schema.find((m) => m.model === "CourseInstructor")!.people).toEqual(["userId"]);
    expect(schema.find((m) => m.model === "Project")!.people).toEqual(["authorId"]);
  });
});
