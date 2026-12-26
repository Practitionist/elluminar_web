import { redirect } from "next/navigation";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getSession } from "@/lib/auth/session";
import { confirmAgeHref, gateNextPath, hasConfirmedAdulthood } from "@/lib/consent/gate";

import { ConfirmAgeForm } from "./confirm-age-form";

export const metadata = { title: "Before you continue" };

/**
 * The one-time gate for accounts without a confirmation (Google sign-up, older accounts). It reads
 * the bare session: using `requireUser` here would redirect the page to itself.
 */
export default async function ConfirmAgePage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next: raw } = await searchParams;
  const next = gateNextPath(typeof raw === "string" ? raw : null);
  const session = await getSession();
  if (!session) redirect(`/sign-in?next=${encodeURIComponent(confirmAgeHref(next))}`);
  if (hasConfirmedAdulthood(session.user)) redirect(next);

  return (
    <Card className="border-border rounded-3xl border ring-0 [--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle className="font-display text-2xl font-medium tracking-tight">
          Before you continue
        </CardTitle>
        <CardDescription>We ask this once, for {session.user.email}.</CardDescription>
      </CardHeader>
      <CardContent>
        <ConfirmAgeForm next={next} />
      </CardContent>
    </Card>
  );
}
