import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { admin, twoFactor } from "better-auth/plugins";

import { env } from "@/env";
import { platformRoles } from "@/lib/auth/admin-access";
import { db } from "@/lib/db";
import { createAuthSecondaryStorage } from "@/lib/auth/secondary-storage";
import { sendEmail } from "@/lib/email";
import { vercelPreviewOrigins } from "@/lib/vercel-build-env";

export const auth = betterAuth({
  appName: "elluminar",
  baseURL: env.NEXT_PUBLIC_APP_URL,
  trustedOrigins: vercelPreviewOrigins(process.env),
  secret: env.BETTER_AUTH_SECRET,
  database: prismaAdapter(db, { provider: "postgresql" }),

  // Ids are uuid columns. Better Auth sends none, so the Prisma client fills them
  // from `@default(uuid(7))` in the schema; the database itself has no default.
  advanced: { database: { generateId: false } },

  user: {
    additionalFields: {
      phone: { type: "string", required: false },
      timezone: { type: "string", required: false, defaultValue: "Asia/Kolkata" },
      locale: { type: "string", required: false, defaultValue: "en" },
      onboardedAt: { type: "date", required: false, input: false },
    },
  },

  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    sendResetPassword: async ({ user, url }) => {
      await sendEmail({
        to: user.email,
        subject: "Reset your password",
        text: `Hi ${user.name},\n\nReset your password: ${url}\n\nIf you didn't request this, ignore this email.`,
      });
    },
  },

  emailVerification: {
    sendOnSignUp: true,
    autoSignInAfterVerification: true,
    sendVerificationEmail: async ({ user, url }) => {
      await sendEmail({
        to: user.email,
        subject: "Verify your email",
        text: `Hi ${user.name},\n\nConfirm your email to activate your account: ${url}`,
      });
    },
  },

  socialProviders: {
    ...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? {
          google: {
            clientId: env.GOOGLE_CLIENT_ID,
            clientSecret: env.GOOGLE_CLIENT_SECRET,
          },
        }
      : {}),
  },

  session: {
    cookieCache: {
      enabled: true,
      maxAge: 5 * 60,
    },
    // With secondaryStorage configured, better-auth defaults to storing session
    // records in it. We only want Redis for rate limiting — sessions stay in
    // Postgres so an Upstash outage/eviction can never log users out.
    storeSessionInDatabase: true,
  },

  // Same for verification values (email verification, password-reset tokens):
  // durable in Postgres, not subject to Redis TTL/eviction.
  verification: {
    storeInDatabase: true,
  },

  // Shared store for rate limiting (issue #35): Upstash Redis via
  // secondaryStorage when configured — limits hold across serverless instances.
  // Falls back to per-instance memory in local dev / pre-provisioning; escalate
  // only if credential-stuffing still shows up in Sentry.
  secondaryStorage: createAuthSecondaryStorage() ?? undefined,

  // Brute-force protection on auth endpoints (issue #35). Storage is shared
  // (secondaryStorage) when Upstash is configured; otherwise memory.
  rateLimit: {
    enabled: true,
    window: 60,
    max: 60,
    customRules: {
      "/sign-in/email": { window: 60, max: 5 },
      "/sign-up/email": { window: 60, max: 3 },
      "/request-password-reset": { window: 300, max: 3 },
      "/two-factor/verify-totp": { window: 60, max: 5 },
    },
  },

  databaseHooks: {
    session: {
      create: {
        // Seat auto-match on every sign-in (email/password, OAuth):
        // claims INVITED enterprise seats for verified emails. Defensively
        // wrapped — enterprise failures must never block sign-in.
        after: async (session) => {
          try {
            const user = await db.user.findUnique({
              where: { id: session.userId },
              select: { id: true, email: true, emailVerified: true },
            });
            if (user?.emailVerified) {
              const { activateSeatsForUser } = await import("@/lib/enterprise/roster");
              await activateSeatsForUser(user.id, user.email);
            }
          } catch (err) {
            console.error("[seat auto-match]", err);
          }
        },
      },
    },
  },

  plugins: [
    admin({
      defaultRole: "USER",
      adminRoles: ["ADMIN"],
      // Role names are the PlatformRole enum values, so the permission table must be too.
      roles: platformRoles,
    }),
    twoFactor({
      issuer: "elluminar",
    }),
    // Must be last: applies Set-Cookie handling for Next.js server actions.
    nextCookies(),
  ],
});

export type Auth = typeof auth;
