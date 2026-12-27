import { defineConfig } from "@playwright/test";

/**
 * Browser tests of the few screens a person must get through. CI runs them against the built app and a
 * throwaway, demo-seeded database (the `browser` job of `.github/workflows/ci.yml`). On your own machine
 * they start `pnpm dev`; an agent never runs them.
 */

const APP = "http://localhost:3100";
const STAND_INS_PORT = "3199";
const STAND_INS = `http://127.0.0.1:${STAND_INS_PORT}`;
const inCi = Boolean(process.env.CI);

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 30_000,
  // One database for all of them.
  workers: 1,
  forbidOnly: inCi,
  retries: inCi ? 1 : 0,
  reporter: inCi ? [["github"], ["list"]] : "list",
  use: {
    baseURL: APP,
    trace: "on-first-retry",
    locale: "en-IN",
    timezoneId: "Asia/Kolkata",
  },
  webServer: [
    {
      command: "pnpm exec tsx tests/e2e/support/stand-ins.ts",
      url: STAND_INS,
      reuseExistingServer: !inCi,
      env: { STAND_INS_PORT },
    },
    {
      command: inCi ? "pnpm start" : "pnpm dev",
      url: `${APP}/api/auth/ok`,
      reuseExistingServer: !inCi,
      timeout: 120_000,
      env: {
        PORT: "3100",
        NEXT_PUBLIC_APP_URL: APP,
        // The vendors' own settings, pointed at the stand-ins. Only made-up addresses get email, and
        // payments stay unset, so nothing here can reach a real person or a real account.
        RESEND_API_KEY: "not-a-real-key",
        RESEND_BASE_URL: STAND_INS,
        EMAIL_DELIVERY_MODE: "allowlist",
        EMAIL_ALLOWLIST: "@rehearsal.test",
        NEXT_PUBLIC_SUPABASE_URL: STAND_INS,
        SUPABASE_SERVICE_ROLE_KEY: "not-a-real-key",
        RAZORPAY_KEY_ID: "",
        RAZORPAY_KEY_SECRET: "",
      },
    },
  ],
});
