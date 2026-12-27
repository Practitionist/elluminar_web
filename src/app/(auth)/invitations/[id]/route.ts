import { redirect } from "next/navigation";

import { waitingInvitationPath } from "@/lib/auth/organizations";
import { INVITATIONS_PATH, invitationsNextPath, withNext } from "@/lib/auth/safe-redirect";
import { getSession } from "@/lib/auth/session";

/**
 * Opens one of the signed-in person's waiting invitations. The signed address is made here and not on
 * the list, where a screen recording would keep it. It changes nothing.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const next = invitationsNextPath(new URL(request.url).searchParams.get("next"));
  const list = withNext(INVITATIONS_PATH, next);
  const { id } = await params;
  const session = await getSession();
  const path = session && (await waitingInvitationPath(session.user.id, id));
  // The list asks for the sign-in, and says what is still open.
  redirect(path ? withNext(path, next) : list);
}
