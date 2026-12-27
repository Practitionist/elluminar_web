/**
 * Writes the generated part of `prisma/migrations/0_init/migration.sql` again from `prisma/schema.prisma` and
 * keeps the hand-written part as it is. Offline: it never connects to a database.
 *
 *   node scripts/ci/regenerate-init.mts
 *
 * Only for as long as `0_init` may be corrected (prisma/AGENTS.md, rule 1).
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const FILE = "prisma/migrations/0_init/migration.sql";

/** `file` with everything between its header and "Hand-written invariants" replaced by `generated`. */
export function replaceGenerated(file: string, generated: string): string {
  const start = file.search(/^-- CreateSchema$/m);
  const end = file.search(/^-- ═+\n-- Hand-written invariants$/m);
  if (start < 0 || end < start)
    throw new Error("The migration has no generated part followed by the hand-written one.");
  if (!generated.startsWith("-- CreateSchema\n")) throw new Error("This is not a whole schema.");
  return `${file.slice(0, start)}${generated.trimEnd()}\n\n${file.slice(end)}`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const diff = "migrate diff --from-empty --to-schema prisma/schema.prisma --script";
  const generated = execFileSync("node_modules/.bin/prisma", diff.split(" "), {
    encoding: "utf8",
    // prisma.config.ts asks for an address. Nothing listens at this one, and nothing is asked of it.
    env: { ...process.env, DIRECT_URL: "postgresql://unused:unused@localhost:1/unused" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  writeFileSync(FILE, replaceGenerated(readFileSync(FILE, "utf8"), generated));
  console.log(`${FILE} has the generated part of prisma/schema.prisma.`);
}
