import Link from "next/link";
import { redirect } from "next/navigation";

import { OrganizationNotice } from "@/components/learning/organization-notice";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { openInvitation } from "@/lib/auth/organizations";
import { invitationsNextPath, withNext } from "@/lib/auth/safe-redirect";
import { getSession } from "@/lib/auth/session";
import { hasOrganizationNotice, ORGANIZATION_NOTICE_KEY } from "@/lib/consent/organization-notice";

import { AnswerButtons } from "./answer-buttons";

export const metadata = { title: "Invitation" };

type Refusal = Extract<Awaited<ReturnType<typeof openInvitation>>, { ok: false }>["reason"];

const REFUSED: Record<Refusal, string> = {
  invalid:
    "This invitation was already answered, was replaced by a newer email, or has expired. Ask whoever invited you to send it again.",
  "wrong-recipient":
    "This invitation was sent to a different email address. Sign in with the account that has that address.",
  unverified: "Confirm your email address first, then open the invitation again.",
  "org-unavailable": "This organisation isn't accepting new members right now.",
};

/** Opening the page changes nothing: mail programs and link scanners open it too. */
export default async function AcceptInvitationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { id: token } = await params;
  const query = await searchParams;
  const next = typeof query.next === "string" ? invitationsNextPath(query.next) : undefined;
  const session = await getSession();
  if (!session) {
    const here = `/accept-invitation/${token}`;
    redirect(withNext("/sign-in", next ? withNext(here, next) : here));
  }
  const opened = await openInvitation({
    token,
    userId: session.user.id,
    userEmail: session.user.email,
  });

  if (!opened.ok) {
    return (
      <InvitationCard title="This invitation can't be opened" description={REFUSED[opened.reason]}>
        <Button render={<Link href="/learn" />} variant="outline" className="rounded-full">
          Go to your dashboard
        </Button>
      </InvitationCard>
    );
  }

  const { organization } = opened.invitation;
  const withNotice = hasOrganizationNotice(organization);
  return (
    <InvitationCard
      title={`Join ${organization.displayName}`}
      description={
        withNotice
          ? `${organization.displayName} invited you to learn here. Read what it will be able to see, then decide.`
          : "You've been invited to collaborate. Accept to join the team."
      }
    >
      {withNotice ? <OrganizationNotice /> : null}
      <AnswerButtons
        token={token}
        notice={withNotice ? ORGANIZATION_NOTICE_KEY : undefined}
        next={next}
      />
    </InvitationCard>
  );
}

function InvitationCard({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <Card className="border-border rounded-3xl border ring-0 [--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle className="font-display text-2xl font-medium tracking-tight">{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">{children}</CardContent>
    </Card>
  );
}
