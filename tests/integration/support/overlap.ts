import { setTimeout as sleep } from "node:timers/promises";

import { db } from "@/lib/db";

/**
 * Resolves once some statement waits for a row lock. A test holds the lock in a transaction, starts the
 * other call, awaits this and commits: the two then overlap every time, and not only when timing allows.
 */
export async function someoneWaits() {
  for (let i = 0; i < 80; i++) {
    const [row] = await db.$queryRaw<Array<{ waiting: number }>>`
      SELECT count(*)::int AS "waiting" FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock'`;
    if (row!.waiting > 0) return;
    await sleep(50);
  }
  throw new Error("nothing waited for the lock");
}
