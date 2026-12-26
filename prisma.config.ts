import "dotenv/config";
import { defineConfig, env } from "prisma/config";

export default defineConfig({
  // One schema file; hand-written invariants live in prisma/migrations/0_init/migration.sql.
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    // Prisma CLI (migrate/studio) uses the direct/session connection.
    // Runtime queries use the pooled DATABASE_URL via @prisma/adapter-pg (src/lib/db.ts).
    url: env("DIRECT_URL"),
  },
});
