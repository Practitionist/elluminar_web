import { requireUser } from "@/lib/auth/session";
import { db } from "@/lib/db";

import { AccountSection } from "../section";
import { ChangePasswordForm, SetPasswordByEmail } from "./password-forms";

export const metadata = { title: "Password" };

export default async function PasswordPage() {
  const { user } = await requireUser("/account/password");
  const hasPassword = await db.account.findFirst({
    where: { userId: user.id, providerId: "credential", password: { not: null } },
    select: { id: true },
  });
  return (
    <AccountSection
      title="Password"
      description={
        hasPassword
          ? "Changing it signs you out on every other device."
          : "You sign in with Google, so this account has no password."
      }
    >
      {hasPassword ? <ChangePasswordForm /> : <SetPasswordByEmail email={user.email} />}
    </AccountSection>
  );
}
