import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { Prisma } from "@/generated/prisma/client";
import { isUniqueViolationOn, uniqueViolationColumns } from "@/lib/prisma-error";

/**
 * Regression cover for the Prisma 7 unique-violation shape.
 *
 * Prisma 7 + @prisma/adapter-pg stops populating `meta.target` and instead nests
 * the violated columns under `meta.driverAdapterError.cause.constraint`, filled
 * by parsing Postgres' DETAIL line — which quotes camelCase identifiers. A guard
 * written against `meta.target` is therefore silently always-false, which is how
 * the submission retry loop became dead code.
 */

function knownError(meta: Record<string, unknown>, code = "P2002") {
  return new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
    code,
    clientVersion: "7.8.0",
    meta,
  });
}

/** What @prisma/adapter-pg@7.8.0 actually produces for Postgres SQLSTATE 23505. */
const pgAdapterError = (fields: string[]) =>
  knownError({
    driverAdapterError: {
      cause: { kind: "UniqueConstraintViolation", constraint: { fields } },
    },
  });

describe("uniqueViolationColumns", () => {
  it("reads the Prisma 7 driver-adapter shape and strips Postgres' quoting", () => {
    const err = pgAdapterError(['"assignmentId"', '"userId"', '"attemptNo"']);
    expect(uniqueViolationColumns(err)).toEqual(["assignmentId", "userId", "attemptNo"]);
  });

  it("reads the constraint-name (index) shape", () => {
    const err = knownError({
      driverAdapterError: {
        cause: {
          kind: "UniqueConstraintViolation",
          constraint: { index: "AssignmentSubmission_assignmentId_userId_attemptNo_key" },
        },
      },
    });
    expect(uniqueViolationColumns(err)).toEqual([
      "AssignmentSubmission_assignmentId_userId_attemptNo_key",
    ]);
  });

  it("still reads legacy meta.target (non-adapter engines)", () => {
    expect(uniqueViolationColumns(knownError({ target: ["assignmentId", "attemptNo"] }))).toEqual([
      "assignmentId",
      "attemptNo",
    ]);
    expect(
      uniqueViolationColumns(knownError({ target: "AssignmentSubmission_attemptNo_key" })),
    ).toEqual(["AssignmentSubmission_attemptNo_key"]);
  });

  it("returns null when the driver reported no column detail", () => {
    expect(uniqueViolationColumns(knownError({ driverAdapterError: { cause: {} } }))).toBeNull();
    expect(uniqueViolationColumns(knownError({}))).toBeNull();
  });

  it("ignores non-P2002 and non-Prisma errors", () => {
    expect(uniqueViolationColumns(knownError({}, "P2003"))).toBeNull();
    expect(uniqueViolationColumns(new Error("nope"))).toBeNull();
  });
});

describe("isUniqueViolationOn", () => {
  it("matches the attempt-number unique on the real Prisma 7 pg shape", () => {
    const err = pgAdapterError(['"assignmentId"', '"userId"', '"attemptNo"']);
    expect(isUniqueViolationOn(err, "attemptNo")).toBe(true);
  });

  it("matches when the constraint name merely contains the column", () => {
    const err = knownError({
      driverAdapterError: {
        cause: { constraint: { index: "AssignmentSubmission_assignmentId_userId_attemptNo_key" } },
      },
    });
    expect(isUniqueViolationOn(err, "attemptNo")).toBe(true);
  });

  it("matches Prisma field names against the snake_case columns Postgres reports", () => {
    expect(
      isUniqueViolationOn(
        pgAdapterError(["provider", "provider_payment_ref"]),
        "providerPaymentRef",
      ),
    ).toBe(true);
    expect(isUniqueViolationOn(pgAdapterError(["order_item_id"]), "orderItemId")).toBe(true);
    const byIndex = knownError({
      driverAdapterError: {
        cause: {
          constraint: { index: "assignment_submissions_assignment_id_user_id_attempt_no_key" },
        },
      },
    });
    expect(isUniqueViolationOn(byIndex, "attemptNo")).toBe(true);
  });

  it("does not match a different snake_case column", () => {
    expect(isUniqueViolationOn(pgAdapterError(["provider_order_ref"]), "providerPaymentRef")).toBe(
      false,
    );
  });

  it("does not match an unrelated unique index", () => {
    expect(isUniqueViolationOn(pgAdapterError(['"email"']), "attemptNo")).toBe(false);
  });

  it("falls back to the bare P2002 when no column detail is available", () => {
    // Postgres omits DETAIL in some configurations; failing toward the caller's
    // recovery path beats masking the duplicate as an unknown server error.
    expect(isUniqueViolationOn(knownError({}), "attemptNo")).toBe(true);
  });

  it("is false for other error codes and plain errors", () => {
    expect(isUniqueViolationOn(knownError({}, "P2025"), "attemptNo")).toBe(false);
    expect(isUniqueViolationOn(new Error("boom"), "attemptNo")).toBe(false);
  });

  it("documents why the old meta.target guard was always false", () => {
    const err = pgAdapterError(['"assignmentId"', '"userId"', '"attemptNo"']);
    const legacyGuard = String(
      (err.meta as { target?: string[] } | null)?.target?.[0] ?? "",
    ).includes("assignmentId");
    expect(legacyGuard).toBe(false);
    expect(isUniqueViolationOn(err, "attemptNo")).toBe(true);
  });
});

/** What @prisma/adapter-pg 7.10 and later produce: the index name and no columns. */
const pgIndexError = (index: string) =>
  knownError({
    driverAdapterError: { cause: { kind: "UniqueConstraintViolation", constraint: { index } } },
  });

/** Every unique index in the migrations, with the columns it covers, under the names a later rename gave them. */
function uniqueIndexes() {
  const dir = path.resolve(__dirname, "../../prisma/migrations");
  const sql = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => readFileSync(path.join(dir, entry.name, "migration.sql"), "utf8"))
    .join("\n");
  const pattern =
    /CREATE UNIQUE INDEX (?:IF NOT EXISTS )?"?(\w+)"?\s+ON\s+(?:public\.)?"?(\w+)"?\s*(?:USING \w+\s*)?\(([^;]*?)\)\s*(?:NULLS|WHERE|;)/g;
  const found = [...sql.matchAll(pattern)].map(([, name, table, columns]) => ({
    name: name!,
    table: table!,
    columns: [...columns!.matchAll(/"(\w+)"/g)].map((m) => m[1]!),
  }));
  for (const [, from, to] of sql.matchAll(/^ALTER TABLE "(\w+)" RENAME TO "(\w+)";/gm)) {
    for (const index of found) if (index.table === from) index.table = to!;
  }
  for (const [, table, from, to] of sql.matchAll(
    /^ALTER TABLE "(\w+)" RENAME COLUMN "(\w+)" TO "(\w+)";/gm,
  )) {
    for (const index of found) {
      if (index.table === table) index.columns = index.columns.map((c) => (c === from ? to! : c));
    }
  }
  for (const [, from, to] of sql.matchAll(/^ALTER INDEX "(\w+)" RENAME TO "(\w+)";/gm)) {
    for (const index of found) if (index.name === from) index.name = to!;
  }
  // An index made again under its name covers what the last one says.
  const latest = [...new Map(found.map((index) => [index.name, index])).values()];
  return { read: found.length, declared: sql.match(/CREATE UNIQUE INDEX/g)?.length ?? 0, found: latest };
}

describe("index names from the migrations", () => {
  const { read, found, declared } = uniqueIndexes();

  it("reads every unique index, so none is skipped silently", () => {
    expect(read).toBe(declared);
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter((index) => index.columns.length === 0)).toEqual([]);
  });

  it.each(found)("$name is recognised by its columns", ({ name, columns }) => {
    expect(isUniqueViolationOn(pgIndexError(name), ...columns)).toBe(true);
    expect(isUniqueViolationOn(pgIndexError(name), "noSuchColumn")).toBe(false);
  });
});
