import "server-only";

import { cache } from "react";

import { db } from "@/lib/db";

export const PORTFOLIO_FLAG = "portfolio";

/** Whether portfolios are there at all: the editor, its menu entry and the public pages. Off until their words are approved. */
export const portfoliosOn = cache(async (): Promise<boolean> => {
  const flag = await db.featureFlag.findUnique({ where: { key: PORTFOLIO_FLAG }, select: { enabled: true } });
  return flag?.enabled ?? false;
});
