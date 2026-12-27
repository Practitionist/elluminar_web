import { vi } from "vitest";

import { db } from "@/lib/db";

import type { TestUser } from "./fixtures";
import { actAs } from "./session";

export const inDays = (days: number) => new Date(Date.now() + days * 86_400_000);

/**
 * Moves the clock for staff who sign in on that day and give their two-factor code then. The pass that
 * `createUser` sets up lasts an hour, so without a new one the guard rightly refuses them.
 */
export async function staffOn(day: Date, staff: TestUser) {
  await db.verification.updateMany({
    where: { identifier: `two-factor-passed:sess_${staff.id}` },
    data: { expiresAt: new Date(day.getTime() + 3_600_000) },
  });
  if (vi.isFakeTimers()) vi.setSystemTime(day);
  else vi.useFakeTimers({ toFake: ["Date"], now: day });
  actAs(staff);
}
