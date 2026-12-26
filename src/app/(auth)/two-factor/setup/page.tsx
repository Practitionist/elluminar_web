import { redirect } from "next/navigation";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { isPlatformAdmin } from "@/lib/auth/roles";
import { requireUser } from "@/lib/auth/session";
import {
  isRecentSignIn,
  TWO_FACTOR_PATH,
  TWO_FACTOR_SETUP_PATH,
} from "@/lib/auth/two-factor";
import { db } from "@/lib/db";

import { ManageTwoFactor } from "./manage-two-factor";
import { SetUpTwoFactor, SignInAgain } from "./set-up-two-factor";

export const metadata = { title: "Two-factor authentication" };

/** Staff only: sets two-factor up, or manages it once this session has passed it. */
export default async function TwoFactorSetupPage() {
  const { session, staff } = await requireUser(TWO_FACTOR_SETUP_PATH);
  if (!staff) redirect("/");
  if (staff.missing === "code") {
    redirect(`${TWO_FACTOR_PATH}?next=${encodeURIComponent(TWO_FACTOR_SETUP_PATH)}`);
  }

  const home = isPlatformAdmin(staff.role) ? "/admin" : "/learn";
  const content = async () => {
    if (staff.missing === null) return <ManageTwoFactor home={home} />;
    if (!isRecentSignIn(session)) return <SignInAgain />;
    const account = await db.account.findFirst({
      where: { userId: session.userId, providerId: "credential", password: { not: null } },
      select: { id: true },
    });
    return <SetUpTwoFactor hasPassword={account !== null} home={home} />;
  };

  return (
    <Card className="border-border rounded-3xl border ring-0 [--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle className="font-display text-2xl font-medium tracking-tight">
          Two-factor authentication
        </CardTitle>
        <CardDescription>
          {staff.missing === null
            ? "It is on. Staff pages ask for a code after each sign-in, and once a week."
            : "Staff pages need a code from your phone as well as your sign-in. Set it up once."}
        </CardDescription>
      </CardHeader>
      <CardContent>{await content()}</CardContent>
    </Card>
  );
}
