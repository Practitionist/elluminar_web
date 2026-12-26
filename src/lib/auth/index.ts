import * as Sentry from "@sentry/nextjs";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { admin, twoFactor } from "better-auth/plugins";

import { env } from "@/env";
import { platformRoles } from "@/lib/auth/admin-access";
import { newPasswordProblem } from "@/lib/auth/password-policy";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password-rules";
import { recordAdultAcceptance } from "@/lib/consent";
import { ACCEPT_REQUIRED_MESSAGE, UNDER_AGE_MESSAGE } from "@/lib/consent/notices";
import { db } from "@/lib/db";
import { createAuthRateLimitStorage } from "@/lib/auth/rate-limit-storage";
import { sendEmail } from "@/lib/email";
import { nameProblem, sanitizeName } from "@/lib/names";
import { vercelPreviewOrigins } from "@/lib/vercel-build-env";

/** Endpoints where a person types their own name, so a bad one can be refused with a reason. */
const NAME_ENDPOINTS = ["/sign-up/email", "/update-user"];

/** Endpoints where a person chooses a password. Sign-in is not one: older, shorter ones still work. */
const NEW_PASSWORD_ENDPOINTS = ["/sign-up/email", "/reset-password", "/change-password"];

const FALLBACK_NAME = "Member";

/**
 * Every endpoint of the admin plugin. Nothing in the app calls them, and a role change, a new
 * password or an impersonation made there would leave no audit row, so they answer 404. The plugin
 * stays for `User.role` and for refusing banned users at sign-in. A staff screen that needs one of
 * these goes through our own action, which writes the audit row. A unit test fails when an upgrade
 * adds an endpoint that is not listed.
 */
const ADMIN_PLUGIN_ENDPOINTS = [
  "/admin/ban-user",
  "/admin/create-user",
  "/admin/get-user",
  "/admin/has-permission",
  "/admin/impersonate-user",
  "/admin/list-user-sessions",
  "/admin/list-users",
  "/admin/remove-user",
  "/admin/revoke-user-session",
  "/admin/revoke-user-sessions",
  "/admin/set-role",
  "/admin/set-user-password",
  "/admin/stop-impersonating",
  "/admin/unban-user",
  "/admin/update-user",
];

/** Names written by any other route (a Google profile, an admin) are cleaned, not refused. */
async function withSafeName<T extends { name?: unknown }>(user: T) {
  if (typeof user.name !== "string") return;
  return { data: { ...user, name: sanitizeName(user.name, FALLBACK_NAME) } };
}

export const auth = betterAuth({
  appName: "elluminar",
  baseURL: env.NEXT_PUBLIC_APP_URL,
  trustedOrigins: vercelPreviewOrigins(process.env),
  secret: env.BETTER_AUTH_SECRET,
  disabledPaths: ADMIN_PLUGIN_ENDPOINTS,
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
      // Read by the guards (src/lib/auth/session.ts); written only by src/lib/consent.
      adultConfirmedAt: { type: "date", required: false, input: false },
    },
  },

  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    minPasswordLength: MIN_PASSWORD_LENGTH,
    // A reset is often the answer to a stolen account: it signs out every device.
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url }) => {
      await sendEmail({
        to: user.email,
        subject: "Reset your password",
        text: `Hi ${sanitizeName(user.name, "there")},\n\nReset your password: ${url}\n\nIf you didn't request this, ignore this email.`,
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
        // The address was typed by whoever signed up, who may not own it, so the mail must tell
        // the owner what to do when it was not them.
        text: [
          `Hi ${sanitizeName(user.name, "there")},`,
          "Someone used this email address to create an elluminar account.",
          `If it was you, confirm your email to activate the account: ${url}`,
          "If it was not you, ignore this email and do not open the link. Nothing is active until the address is confirmed.",
        ].join("\n\n"),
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

  // Sessions and verification tokens live in Postgres only. There is no `secondaryStorage`:
  // better-auth would read sessions from it first, and a copy held there or in a cookie
  // cache keeps working after a ban, a role change or a revoked session. The price is two
  // indexed lookups (session, then user) per session read.
  session: { cookieCache: { enabled: false } },

  // Brute-force protection on auth endpoints. Behaviour without Redis:
  // `createAuthRateLimitStorage`.
  rateLimit: {
    enabled: true,
    customStorage: createAuthRateLimitStorage(),
    window: 60,
    max: 60,
    customRules: {
      "/sign-in/email": { window: 60, max: 5 },
      "/sign-up/email": { window: 60, max: 3 },
      "/request-password-reset": { window: 300, max: 3 },
      "/two-factor/verify-totp": { window: 60, max: 5 },
    },
  },

  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      // No yes, no account: refused before anything is looked up or stored.
      if (ctx.path === "/sign-up/email") {
        if (ctx.body?.isAdult !== true) {
          throw new APIError("BAD_REQUEST", { message: UNDER_AGE_MESSAGE });
        }
        if (ctx.body?.acceptTerms !== true) {
          throw new APIError("BAD_REQUEST", { message: ACCEPT_REQUIRED_MESSAGE });
        }
      }
      if (NAME_ENDPOINTS.includes(ctx.path)) {
        const name: unknown = ctx.body?.name;
        const problem = typeof name === "string" ? nameProblem(name) : null;
        if (problem) throw new APIError("BAD_REQUEST", { message: problem });
      }
      // Here and not where the password is hashed, so a refusal does not use up a reset link.
      if (NEW_PASSWORD_ENDPOINTS.includes(ctx.path)) {
        const password: unknown = ctx.body?.newPassword ?? ctx.body?.password;
        const problem = typeof password === "string" ? await newPasswordProblem(password) : null;
        if (problem) throw new APIError("BAD_REQUEST", { message: problem });
      }
    }),
  },

  databaseHooks: {
    user: {
      create: {
        before: withSafeName,
        // Only an email sign-up has answered (the check above). Google and admin-made accounts
        // meet the gate page instead, and so does anyone whose record could not be written here.
        after: async (user, context) => {
          if (context?.path !== "/sign-up/email") return;
          try {
            await recordAdultAcceptance(user.id);
          } catch (err) {
            console.error("[sign-up consent]", err);
            Sentry.captureException(err);
          }
        },
      },
      update: { before: withSafeName },
    },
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
