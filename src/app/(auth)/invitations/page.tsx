import Link from "next/link";
import { redirect } from "next/navigation";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { waitingInvitations } from "@/lib/auth/organizations";
import { ORGANIZATION_ROLE_LABEL } from "@/lib/auth/roles";
import { INVITATIONS_PATH, invitationsNextPath, withNext } from "@/lib/auth/safe-redirect";
import { getSession } from "@/lib/auth/session";
import { confirmAgeHref, hasConfirmedAdulthood } from "@/lib/consent/gate";
import { formatIstDate } from "@/lib/ist";

export const metadata = { title: "Your invitations", robots: { index: false } };

/**
 * Every way of signing in passes here (`afterSignInPath`). Someone with nothing waiting goes straight
 * on, so it reads the bare session: the 18+ question belongs to the page they are going to.
 */
export default async function InvitationsPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next: raw } = await searchParams;
  const next = invitationsNextPath(typeof raw === "string" ? raw : null);
  const here = withNext(INVITATIONS_PATH, next);
  const session = await getSession();
  if (!session) redirect(withNext("/sign-in", here));
  const waiting = await waitingInvitations(session.user.id);
  if (waiting.length === 0) redirect(next);
  if (!hasConfirmedAdulthood(session.user)) redirect(confirmAgeHref(here));

  return (
    <Card className="border-border rounded-3xl border ring-0 [--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle className="font-display text-2xl font-medium tracking-tight">
          {waiting.length === 1 ? "You have an invitation" : "You have invitations"}
        </CardTitle>
        <CardDescription>
          Sent to {session.user.email}. Opening one doesn&apos;t accept it: you decide on the next page.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <ul className="space-y-3">
          {waiting.map((invitation) => (
            <li key={invitation.id} className="border-border space-y-3 rounded-2xl border p-4 text-sm">
              <div>
                <div className="font-extrabold break-words">{invitation.organization.displayName}</div>
                <p className="text-muted-foreground mt-0.5">
                  Join as {ORGANIZATION_ROLE_LABEL[invitation.role]} · open until{" "}
                  {formatIstDate(invitation.expiresAt)}
                </p>
              </div>
              {/* A full load, not a `Link`: the page it leads to has a secret in its address. */}
              <Button
                render={<a href={withNext(`${INVITATIONS_PATH}/${invitation.id}`, next)} />}
                className="w-full rounded-full"
              >
                Read the invitation
              </Button>
            </li>
          ))}
        </ul>
        <Button render={<Link href={next} />} variant="outline" className="w-full rounded-full">
          Decide later
        </Button>
        <p className="text-muted-foreground text-center text-xs">
          Until then you find it on your dashboard.
        </p>
      </CardContent>
    </Card>
  );
}
