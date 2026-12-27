import { requireUser } from "@/lib/auth/session";
import { isRecentSignIn } from "@/lib/auth/two-factor";
import { db } from "@/lib/db";

import { AccountSection } from "../section";
import { ChangeEmailForm } from "./change-email-form";

export const metadata = { title: "Email" };

export default async function EmailPage() {
  const { user, session } = await requireUser("/account/email");
  const hasPassword = await db.account.findFirst({
    where: { userId: user.id, providerId: "credential", password: { not: null } },
    select: { id: true },
  });
  return (
    <AccountSection title="Email" description={<>Your email address is {user.email}.</>}>
      <p className="text-sm text-muted-foreground">
        Access you already have, from a purchase, a college or a company, stays with your account.
        If a college or company has invited your old address and is waiting for your answer, the link in that email keeps working
        for this account until it expires. If you can&apos;t open that mailbox any more, accept it first, or
        ask the college or company to invite your new address. If you use Google to sign in, that
        keeps working.
      </p>
      {hasPassword || isRecentSignIn(session) ? (
        <ChangeEmailForm needsPassword={hasPassword !== null} />
      ) : (
        <p className="text-sm font-semibold">
          To change it, sign out, sign in with Google again, and come back within 15 minutes.
        </p>
      )}
    </AccountSection>
  );
}
