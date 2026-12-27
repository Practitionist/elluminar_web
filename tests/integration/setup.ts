import { beforeEach, vi } from "vitest";

/**
 * Integration harness: the real guards, action clients, Prisma client and
 * Postgres. Only the edges that need a browser, a network or Next's request
 * scope are replaced.
 */

// Hard stop before anything connects: these tests TRUNCATE every table.
const url = process.env.DATABASE_URL ?? "";
let host = "";
try {
  host = new URL(url).hostname;
} catch {
  // fall through to the refusal below
}
if (host !== "localhost" && host !== "127.0.0.1") {
  throw new Error(
    `Integration tests only run against a local Postgres; DATABASE_URL points at "${host || "nothing"}". ` +
      "They truncate every table. Run them in CI, or against a throwaway local database.",
  );
}

vi.mock("@/lib/auth", async () => {
  const { currentSession } = await import("./support/session");
  return { auth: { api: { getSession: async () => currentSession() } } };
});

vi.mock("next/headers", async () => {
  const { cookieJar } = await import("./support/session");
  return { headers: async () => new Headers(), cookies: async () => cookieJar };
});

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  unstable_cache: <T extends (...args: never[]) => unknown>(fn: T) => fn,
}));

/** Work of `after()` that has not ended. The next test waits for it, or it would meet the emptying of the tables. */
const unfinished = vi.hoisted(() => new Set<Promise<unknown>>());

// `after()` needs a request scope. Tests run the work at once instead.
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (work: () => unknown) => {
    const running = Promise.resolve(work());
    unfinished.add(running);
    // Not caught, so that work that fails still fails the run.
    void running.finally(() => unfinished.delete(running));
  },
}));

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  // Pages can be rendered; nothing navigates.
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("@sentry/nextjs", () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  setUser: vi.fn(),
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  withMonitor: (_name: string, fn: () => unknown) => fn(),
}));

vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async () => ({ id: "test" })) }));

vi.mock("@/lib/browser-messages/push", async () => {
  const { fakePush } = await import("./support/fake-push");
  return { push: fakePush.push };
});

// CI runs at any hour, so nobody has quiet hours unless the test is about them (quiet-hours.test.ts).
vi.mock("@/lib/notices/quiet-hours", async (original) => ({
  ...(await original<typeof import("@/lib/notices/quiet-hours")>()),
  DEFAULT_QUIET_HOURS: null,
}));

vi.mock("@/lib/payments", async () => {
  const { fakeProvider } = await import("./support/fake-provider");
  // Pure helpers are the real ones; only the provider client is faked.
  const { toPaymentMethod } = await import("@/lib/payments/provider");
  return { getPaymentProvider: () => fakeProvider, toPaymentMethod };
});

beforeEach(async () => {
  const { db } = await import("@/lib/db");
  const { fakeProvider } = await import("./support/fake-provider");
  const { actAs, cookieJar } = await import("./support/session");
  const { seedTestSettings } = await import("./support/fixtures");

  while (unfinished.size > 0) await Promise.allSettled(unfinished);

  const tables = await db.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
  `;
  // Append-only tables refuse TRUNCATE. The replica role skips their triggers for this transaction
  // only; it needs a superuser, which the CI service container's user is.
  await db.$transaction([
    db.$executeRaw`SET LOCAL session_replication_role = replica`,
    db.$executeRawUnsafe(
      `TRUNCATE ${tables.map((t) => `"public"."${t.tablename}"`).join(", ")} RESTART IDENTITY CASCADE`,
    ),
  ]);
  // Business settings are seeded in real databases; tests start from fixed, non-production values.
  await seedTestSettings();

  (await import("./support/fake-push")).fakePush.reset();
  fakeProvider.reset();
  cookieJar.clear();
  actAs(null);
});
