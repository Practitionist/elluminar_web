import { readFileSync } from "node:fs";

import { db } from "@/lib/db";

const undo = new Error("undo");

/**
 * Runs a migration again over rows of the old shape, reads the result and undoes everything. `before` creates and enters
 * a schema with the old tables; `until` is the heading of the first part that needs the real `public` schema.
 */
export async function replayMigration<T>(
  migration: { folder: string; until: string; before: string[] },
  rows: string[],
  read: (sql: <R>(query: string) => Promise<R[]>) => Promise<T>,
): Promise<T> {
  const statements = readFileSync(`prisma/migrations/${migration.folder}/migration.sql`, "utf8")
    .split(migration.until)[0]!
    .replace(/^\s*--.*$/gm, "")
    .split(/;\s*(?:\n|$)/)
    .filter((statement) => statement.trim());
  let result: T | undefined;
  await db
    .$transaction(
      async (tx) => {
        for (const statement of [...migration.before, ...rows, ...statements]) {
          await tx.$executeRawUnsafe(statement);
        }
        result = await read((query) => tx.$queryRawUnsafe(query));
        throw undo;
      },
      { timeout: 20_000 },
    )
    .catch((err: unknown) => {
      if (err !== undo) throw err;
    });
  return result!;
}
