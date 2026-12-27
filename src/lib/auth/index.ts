import * as Sentry from "@sentry/nextjs";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { admin, emailOTP, twoFactor } from "better-auth/plugins";

import { env } from "@/env";
import {
  checkAccountRequest,
  recordPasswordChange,
  recordPasswordReset,
  UNUSED_SESSION_ENDPOINTS,
} from "@/lib/auth/account";
import { platformRoles } from "@/lib/auth/admin-access";
import { isBlocked, withoutClosedAccounts } from "@/lib/auth/closed-account";
import {
  carriesAccountPassword,
  EMAIL_CODE,
  resendCounterKey,
  SEND_CODE_PATH,
  VERIFY_CODE_PATH,
} from "@/lib/auth/email-code";
import { newPasswordProblem } from "@/lib/auth/password-policy";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password-rules";
import {
  checkTwoFactorRequest,
  generateBackupCodes,
  recordTwoFactorPass,
  TWO_FACTOR_RATE_LIMITS,
  UNUSED_TWO_FACTOR_ENDPOINTS,
} from "@/lib/auth/two-factor";
import { recordAdultAcceptance } from "@/lib/consent";
import { ACCEPT_REQUIRED_MESSAGE, UNDER_AGE_MESSAGE } from "@/lib/consent/notices";
import { db } from "@/lib/db";
import { googleSignInOn } from "@/lib/auth/google";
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
 * stays for `User.role` and for refusing blocked people at sign-in. A staff screen that needs one of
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

/**
 * Ways to confirm an address or sign in that we do not offer over HTTP: the emailed link, and every
 * endpoint of the code plugin except the one that checks a new address. The two email-change ones
 * run only inside our actions (src/actions/account.ts), which ask for the password first: a disabled
 * path is closed to the browser, not to `auth.api`. A unit test fails when an upgrade adds one.
 */
const UNUSED_EMAIL_ENDPOINTS = [
  "/verify-email",
  "/sign-in/email-otp",
  "/forget-password/email-otp",
  "/email-otp/change-email",
  "/email-otp/check-verification-otp",
  "/email-otp/request-email-change",
  "/email-otp/request-password-reset",
  "/email-otp/reset-password",
  "/email-otp/send-verification-otp",
];

const rateLimitStorage = createAuthRateLimitStorage();

async function sendEmailCode(user: { email: string; name: string }): Promise<void> {
  const code = await auth.api.createVerificationOTP({
    body: { email: user.email, type: "email-verification" },
  });
  await sendEmail({
    kind: "sign-in",
    to: user.email,
    // No code here: subjects are logged where mail is not delivered.
    subject: "Your code to confirm your email",
    // The address was typed by whoever signed up, who may not own it, so the mail must tell
    // the owner what to do when it was not them.
    text: [
      `Hi ${sanitizeName(user.name, "there")},`,
      "Someone used this email address to create an elluminar account.",
      `If it was you, type this code on the page where you signed up: ${code}`,
      `It works for ${EMAIL_CODE.expiresInSeconds / 60} minutes. Only the newest code works.`,
      "If it was not you, ignore this email and do not share the code. Nothing is active until the address is confirmed.",
    ].join("\n\n"),
    why: "You got this email because this address was used to create an elluminar account.",
  });
}

async function sendEmailChangeCode(email: string, code: string): Promise<void> {
  await sendEmail({
    kind: "sign-in",
    to: email,
    subject: "Your code to change your email",
    text: [
      "Hi,",
      "Someone signed in to an elluminar account asked to use this email address for it.",
      `If it was you, type this code on the page where you asked: ${code}`,
      `It works for ${EMAIL_CODE.expiresInSeconds / 60} minutes. Only the newest code works.`,
      "If it was not you, ignore this email and do not share the code.",
    ].join("\n\n"),
    why: "You got this email because someone asked to use this address for an elluminar account.",
  });
}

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
  disabledPaths: [
    ...ADMIN_PLUGIN_ENDPOINTS,
    ...UNUSED_EMAIL_ENDPOINTS,
    ...UNUSED_TWO_FACTOR_ENDPOINTS,
    ...UNUSED_SESSION_ENDPOINTS,
  ],
  database: withoutClosedAccounts(prismaAdapter(db, { provider: "postgresql" })),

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
      // Read by `withoutClosedAccounts` only.
      erasedAt: { type: "date", required: false, input: false, returned: false },
    },
  },

  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    minPasswordLength: MIN_PASSWORD_LENGTH,
    // A reset is often the answer to a stolen account: it signs out every device.
    revokeSessionsOnPasswordReset: true,
    onPasswordReset: ({ user }) => recordPasswordReset(user),
    sendResetPassword: async ({ user, url }) => {
      // A blocked person gets nothing. An erased one has no address left.
      if (isBlocked(user as Parameters<typeof isBlocked>[0])) return;
      await sendEmail({
        kind: "sign-in",
        to: user.email,
        subject: "Reset your password",
        text: `Hi ${sanitizeName(user.name, "there")},\n\nReset your password: ${url}\n\nIf you didn't request this, ignore this email.`,
        why: "You got this email because someone asked to reset the password of the account with this address.",
        action: { label: "Reset your password", url },
      });
    },
  },

  emailVerification: {
    sendOnSignUp: true,
    autoSignInAfterVerification: true,
    sendVerificationEmail: ({ user }) => sendEmailCode(user),
  },

  socialProviders: {
    ...(googleSignInOn()
      ? {
          google: {
            clientId: env.GOOGLE_CLIENT_ID!,
            clientSecret: env.GOOGLE_CLIENT_SECRET!,
          },
        }
      : {}),
  },

  // Sessions and verification tokens live in Postgres only. There is no `secondaryStorage`:
  // better-auth would read sessions from it first, and a copy held there or in a cookie
  // cache keeps working after a block, a role change or a revoked session. The price is two
  // indexed lookups (session, then user) per session read.
  session: { cookieCache: { enabled: false } },

  // Brute-force protection on auth endpoints. Behaviour without Redis:
  // `createAuthRateLimitStorage`.
  rateLimit: {
    enabled: true,
    customStorage: rateLimitStorage,
    window: 60,
    max: 60,
    customRules: {
      "/sign-in/email": { window: 60, max: 5 },
      "/sign-up/email": { window: 60, max: 3 },
      "/request-password-reset": { window: 300, max: 3 },
      ...TWO_FACTOR_RATE_LIMITS,
      [SEND_CODE_PATH]: { window: 300, max: 3 },
      [VERIFY_CODE_PATH]: { window: 60, max: 5 },
    },
  },

  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      await checkTwoFactorRequest(ctx, rateLimitStorage.consume);
      await checkAccountRequest(ctx, rateLimitStorage.consume);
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
      if (ctx.path === VERIFY_CODE_PATH && !(await carriesAccountPassword(ctx.context, ctx.body))) {
        // The answer a wrong code gets, so it does not tell whether the account exists.
        throw new APIError("BAD_REQUEST", { code: "INVALID_OTP", message: "Invalid OTP" });
      }
      if (ctx.path === SEND_CODE_PATH) {
        if (!(await carriesAccountPassword(ctx.context, ctx.body))) return ctx.json({ status: true });
        const { allowed } = await rateLimitStorage.consume(resendCounterKey(ctx.body.email), {
          window: 24 * 60 * 60,
          max: EMAIL_CODE.resendsPerDay,
        });
        if (!allowed) {
          throw new APIError("TOO_MANY_REQUESTS", {
            message: "You have asked for too many codes today. Try again tomorrow.",
          });
        }
      }
    }),
    // The answers given at sign-up count once the address is proven. They come again with the code,
    // because nothing is stored about them before. Everyone else (Google, a code typed after
    // signing in, a record that could not be written here) meets the gate page instead.
    after: createAuthMiddleware(async (ctx) => {
      await recordTwoFactorPass(ctx);
      await recordPasswordChange(ctx);
      if (ctx.path !== VERIFY_CODE_PATH || !ctx.context.newSession) return;
      if (ctx.body?.isAdult !== true || ctx.body?.acceptTerms !== true) return;
      try {
        await recordAdultAcceptance(ctx.context.newSession.user.id);
      } catch (err) {
        console.error("[sign-up consent]", err);
        Sentry.captureException(err);
      }
    }),
  },

  databaseHooks: {
    user: {
      create: { before: withSafeName },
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
      // DRAFT, waiting for the owner. Shown at sign-in, to whoever has the right password.
      bannedUserMessage:
        "This account is blocked. The email we sent to its address says why. If you don't agree, write to us on the complaints page.",
    }),
    twoFactor({
      issuer: "elluminar",
      // Staff who only use Google have no password. Anyone who has one must still type it.
      allowPasswordless: true,
      backupCodeOptions: { customBackupCodesGenerate: generateBackupCodes },
    }),
    // Only the code and its checks; `sendEmailCode` sends it.
    emailOTP({
      otpLength: EMAIL_CODE.length,
      expiresIn: EMAIL_CODE.expiresInSeconds,
      allowedAttempts: EMAIL_CODE.attempts,
      storeOTP: "encrypted",
      changeEmail: { enabled: true },
      // better-auth sends only the email-change code; the sign-up code is `sendEmailCode`'s.
      sendVerificationOTP: async ({ email, otp, type }) => {
        if (type !== "change-email") throw new Error("codes are sent by sendEmailCode");
        await sendEmailChangeCode(email, otp);
      },
    }),
    // Must be last: applies Set-Cookie handling for Next.js server actions.
    nextCookies(),
  ],
});

export type Auth = typeof auth;
