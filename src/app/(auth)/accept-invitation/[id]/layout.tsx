import { redirect } from "next/navigation";

import { getSession } from "@/lib/auth/session";
import { confirmAgeHref, hasConfirmedAdulthood } from "@/lib/consent/gate";

/** Applies the age gate before the invitation is shown: the page reads the bare session. */
export default async function AcceptInvitationLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getSession();
  if (session && !hasConfirmedAdulthood(session.user)) {
    redirect(confirmAgeHref(`/accept-invitation/${encodeURIComponent(id)}`));
  }
  return children;
}
