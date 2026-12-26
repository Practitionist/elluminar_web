/**
 * Runs before `pnpm build` on Vercel (`vercel.ts`). Stops the build of a live branch while its
 * database lacks a migration the code needs, so the site never goes live ahead of its database.
 * Reads one table and never writes.
 *
 * Not `prisma migrate status`: that also fails when the database is ahead of the code, which is
 * normal for a rollback and for `prod` while it still shares the practice database.
 */
import { existsSync, readdirSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { Client } from "pg";

import { databasePoolConfig } from "../../src/lib/db-pool-config";

type Env = Record<string, string | undefined>;
export type MigrationRow = { name: string; finished: boolean; rolledBack: boolean };

/** Why this build is not checked, or null when it must be. An unknown environment is checked. */
export function skipReason(env: Env): string | null {
  if (env.VERCEL_ENV === "preview" && env.VERCEL_GIT_COMMIT_REF !== "dev")
    return "this is a pull request preview";
  if (!env.DATABASE_URL) return "no database is connected yet";
  return null;
}

/** Why the site may not go live, or null when every migration in the code has been applied. */
export function notReady(migrations: string[], rows: MigrationRow[]): string | null {
  const failed = rows.filter((row) => !row.finished && !row.rolledBack).map((row) => row.name);
  if (failed.length > 0)
    return `A database change failed or is still running: ${failed.join(", ")}. If the "DB migrate" run on GitHub failed, follow "When a migration fails" in the deployment runbook, section 13.`;

  const applied = new Set(rows.filter((row) => row.finished && !row.rolledBack).map((r) => r.name));
  const missing = migrations.filter((name) => !applied.has(name));
  if (missing.length > 0)
    return `The database is waiting for: ${missing.join(", ")}. Approve the "DB migrate" run on GitHub; the site then builds again by itself. The current site stays up.`;
  return null;
}

async function readRows(): Promise<MigrationRow[]> {
  const { DATABASE_URL = "", DATABASE_CA_CERT } = process.env;
  const client = new Client(databasePoolConfig(DATABASE_URL, DATABASE_CA_CERT));
  await client.connect();
  try {
    const { rows } = await client.query<MigrationRow>(
      `select migration_name as "name", finished_at is not null as "finished",
              rolled_back_at is not null as "rolledBack"
       from public._prisma_migrations`,
    );
    return rows;
  } catch (error) {
    // The table does not exist: an empty database.
    if ((error as { code?: string }).code === "42P01") return [];
    throw error;
  } finally {
    await client.end();
  }
}

async function main() {
  const skip = skipReason(process.env);
  if (skip) return console.log(`Database check skipped: ${skip}.`);

  const root = "prisma/migrations";
  const migrations = readdirSync(root).filter((name) =>
    existsSync(`${root}/${name}/migration.sql`),
  );
  let problem: string | null;
  try {
    problem = notReady(migrations, await readRows());
  } catch (error) {
    const reason = (error as { code?: string }).code ?? (error as Error).message;
    problem = `The database could not be read (${reason}). Check that the Supabase project is not paused and that DATABASE_URL is right, then redeploy.`;
  }
  if (!problem) return console.log("The database has every migration this code needs.");
  console.error(`\nBUILD STOPPED. ${problem}\n`);
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void main();
