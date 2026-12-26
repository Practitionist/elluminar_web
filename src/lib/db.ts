// NOTE: intentionally not importing "server-only" — this module is loaded by
// the BetterAuth CLI and the seed runner outside the React server bundle.
// Never import it from client components.
import { PrismaPg } from "@prisma/adapter-pg";
import { attachDatabasePool } from "@vercel/functions";
import { Pool } from "pg";

import { env } from "@/env";
import { PrismaClient } from "@/generated/prisma/client";

/**
 * Prisma client singleton.
 * Runtime queries go through the pooled DATABASE_URL (Supavisor transaction
 * pooler on Supabase); Prisma CLI/migrations use DIRECT_URL via prisma.config.ts.
 */
const createPrismaClient = () => {
  const pool = new Pool({
    connectionString: env.DATABASE_URL,
    // Transaction poolers multiplex connections; keep the local pool small.
    max: 5,
  });
  // On Vercel, keeps an instance awake just long enough to close idle connections before it
  // is suspended, so they do not leak from the pooler. Does nothing on any other host.
  attachDatabasePool(pool);
  // We made the pool, so `$disconnect()` has to close it.
  const adapter = new PrismaPg(pool, { disposeExternalPool: true });
  return new PrismaClient({
    adapter,
    log: env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });
};

const globalForPrisma = globalThis as unknown as {
  prisma: ReturnType<typeof createPrismaClient> | undefined;
};

export const db = globalForPrisma.prisma ?? createPrismaClient();

if (env.NODE_ENV !== "production") globalForPrisma.prisma = db;
