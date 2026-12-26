"use client";

import { adminClient, emailOTPClient, twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

import { platformRoles } from "@/lib/auth/admin-access";

export const authClient = createAuthClient({
  plugins: [
    adminClient({ roles: platformRoles }),
    emailOTPClient(),
    twoFactorClient({
      onTwoFactorRedirect() {
        // Keeps `next`, the page asked for before signing in.
        window.location.href = `/two-factor${window.location.search}`;
      },
    }),
  ],
});

export const { signIn, signUp, signOut, useSession } = authClient;
