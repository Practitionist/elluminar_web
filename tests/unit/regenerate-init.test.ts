import { describe, expect, it } from "vitest";

import { replaceGenerated } from "../../scripts/ci/regenerate-init.mjs";

describe("replaceGenerated", () => {
  const rule = `-- ${"═".repeat(9)}\n-- Hand-written invariants\n-- ${"═".repeat(9)}\nCHECKS\n`;
  const file = `-- header\n\n-- CreateSchema\nOLD\n\n${rule}`;

  it("replaces the generated part and nothing else", () => {
    expect(replaceGenerated(file, "-- CreateSchema\nNEW\n")).toBe(
      `-- header\n\n-- CreateSchema\nNEW\n\n${rule}`,
    );
  });

  it("refuses a file or an output that it does not know", () => {
    expect(() => replaceGenerated("-- CreateSchema\nOLD\n", "-- CreateSchema\nNEW\n")).toThrow();
    expect(() => replaceGenerated(file, "Prisma says something else")).toThrow();
  });
});
