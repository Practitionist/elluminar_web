import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";

/**
 * Environment validation — the single source of truth for configuration.
 * Provider keys are optional so the app boots without every vendor configured;
 * code paths that need a provider must guard on its presence.
 */
export const env = createEnv({
  server: {
    // Database (Supabase Postgres)
    // DATABASE_URL: Supavisor transaction pooler (:6543) — runtime queries
    // DIRECT_URL:   session connection (:5432) — Prisma CLI / migrations
    DATABASE_URL: z.url(),
    DIRECT_URL: z.url(),
    // The database's certificate authority (PEM). Remote connections always use TLS; with
    // this set the server's certificate is also verified (src/lib/db-pool-config.ts).
    DATABASE_CA_CERT: z.string().includes("-----BEGIN CERTIFICATE-----").optional(),

    // Auth
    BETTER_AUTH_SECRET: z.string().min(32),
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),

    // Shared rate-limit store for auth and server actions (Upstash Redis,
    // optional — auth falls back to memory, actions fail open without it)
    UPSTASH_REDIS_REST_URL: z.url().optional(),
    UPSTASH_REDIS_REST_TOKEN: z.string().optional(),

    // Payments (Razorpay pre-MVP; Dodo post-MVP)
    RAZORPAY_KEY_ID: z.string().optional(),
    RAZORPAY_KEY_SECRET: z.string().optional(),
    RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
    // The secret being rotated out; accepted alongside the current one.
    RAZORPAY_WEBHOOK_SECRET_PREVIOUS: z.string().optional(),

    // Uploaded video (Cloudflare Stream). Uploading is hidden until the first five are set
    // (src/lib/video); without the webhook secret the sweeper notices finished videos.
    CLOUDFLARE_ACCOUNT_ID: z.string().optional(),
    CLOUDFLARE_STREAM_API_TOKEN: z.string().optional(),
    CLOUDFLARE_STREAM_CUSTOMER_CODE: z.string().optional(),
    CLOUDFLARE_STREAM_SIGNING_KEY_ID: z.string().optional(),
    CLOUDFLARE_STREAM_SIGNING_KEY: z.string().optional(),
    CLOUDFLARE_STREAM_WEBHOOK_SECRET: z.string().optional(),

    // Chat (Stream, chat only). Without both keys there is no chat anywhere (src/lib/chat).
    STREAM_API_KEY: z.string().optional(),
    STREAM_API_SECRET: z.string().optional(),
    // How many people a month the plan allows; staff are warned at 70 percent. Unset: 1000.
    STREAM_MONTHLY_USER_LIMIT: z.coerce.number().int().positive().optional(),

    // Email (Resend)
    RESEND_API_KEY: z.string().optional(),
    EMAIL_FROM: z.string().default("elluminar <onboarding@resend.dev>"),
    // live = send to anyone; allowlist = only EMAIL_ALLOWLIST; log = never send.
    // Unset: live on the production deploy, allowlist elsewhere (src/lib/email).
    EMAIL_DELIVERY_MODE: z.enum(["live", "allowlist", "log"]).optional(),
    EMAIL_ALLOWLIST: z.string().optional(),
    // What the email plan sends in a UTC day. Every share of it follows (src/lib/email/shares.ts). Below 20 a share would be empty.
    EMAIL_DAILY_LIMIT: z.coerce.number().int().min(20),

    // Messages in the browser (Web Push). Without both keys the feature is nowhere (src/lib/browser-messages).
    WEB_PUSH_PUBLIC_KEY: z.string().regex(/^[\w-]{87}$/).optional(),
    WEB_PUSH_PRIVATE_KEY: z.string().regex(/^[\w-]{43}$/).optional(),

    // Supabase Storage (server-side, service role)
    SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),

    // Scheduled function auth
    CRON_SECRET: z.string().optional(),

    // Observability (Sentry)
    SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).optional(),

    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
  },
  client: {
    NEXT_PUBLIC_APP_URL: z.url().default("http://localhost:3000"),
    NEXT_PUBLIC_RAZORPAY_KEY_ID: z.string().optional(),
    NEXT_PUBLIC_SUPABASE_URL: z.url().optional(),
    NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().optional(),
    NEXT_PUBLIC_SENTRY_DSN: z.url().optional(),
  },
  runtimeEnv: {
    DATABASE_URL: process.env.DATABASE_URL,
    DIRECT_URL: process.env.DIRECT_URL,
    DATABASE_CA_CERT: process.env.DATABASE_CA_CERT,
    BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
    UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL,
    UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN,
    RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID,
    RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET,
    RAZORPAY_WEBHOOK_SECRET: process.env.RAZORPAY_WEBHOOK_SECRET,
    RAZORPAY_WEBHOOK_SECRET_PREVIOUS: process.env.RAZORPAY_WEBHOOK_SECRET_PREVIOUS,
    CLOUDFLARE_ACCOUNT_ID: process.env.CLOUDFLARE_ACCOUNT_ID,
    CLOUDFLARE_STREAM_API_TOKEN: process.env.CLOUDFLARE_STREAM_API_TOKEN,
    CLOUDFLARE_STREAM_CUSTOMER_CODE: process.env.CLOUDFLARE_STREAM_CUSTOMER_CODE,
    CLOUDFLARE_STREAM_SIGNING_KEY_ID: process.env.CLOUDFLARE_STREAM_SIGNING_KEY_ID,
    CLOUDFLARE_STREAM_SIGNING_KEY: process.env.CLOUDFLARE_STREAM_SIGNING_KEY,
    CLOUDFLARE_STREAM_WEBHOOK_SECRET: process.env.CLOUDFLARE_STREAM_WEBHOOK_SECRET,
    STREAM_API_KEY: process.env.STREAM_API_KEY,
    STREAM_API_SECRET: process.env.STREAM_API_SECRET,
    STREAM_MONTHLY_USER_LIMIT: process.env.STREAM_MONTHLY_USER_LIMIT,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    EMAIL_FROM: process.env.EMAIL_FROM,
    EMAIL_DELIVERY_MODE: process.env.EMAIL_DELIVERY_MODE,
    EMAIL_ALLOWLIST: process.env.EMAIL_ALLOWLIST,
    // Here and not as a default above, so that it also holds where validation is skipped, as in the tests.
    EMAIL_DAILY_LIMIT: process.env.EMAIL_DAILY_LIMIT || 100,
    WEB_PUSH_PUBLIC_KEY: process.env.WEB_PUSH_PUBLIC_KEY,
    WEB_PUSH_PRIVATE_KEY: process.env.WEB_PUSH_PRIVATE_KEY,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    CRON_SECRET: process.env.CRON_SECRET,
    SENTRY_TRACES_SAMPLE_RATE: process.env.SENTRY_TRACES_SAMPLE_RATE,
    NODE_ENV: process.env.NODE_ENV,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
    NEXT_PUBLIC_RAZORPAY_KEY_ID: process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    NEXT_PUBLIC_SENTRY_DSN: process.env.NEXT_PUBLIC_SENTRY_DSN,
  },
  skipValidation: !!process.env.SKIP_ENV_VALIDATION,
  emptyStringAsUndefined: true,
});
