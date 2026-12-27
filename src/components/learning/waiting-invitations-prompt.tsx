import Link from "next/link";

import { waitingInvitations } from "@/lib/auth/organizations";
import { INVITATIONS_PATH } from "@/lib/auth/safe-redirect";

/** Keeps an invitation in sight after its owner put it off, until it is answered or lapses. */
export async function WaitingInvitationsPrompt({ userId }: { userId: string }) {
  const waiting = await waitingInvitations(userId);
  if (waiting.length === 0) return null;
  return (
    <div className="border-primary/30 bg-primary-subtle text-primary-subtle-foreground rounded-2xl border px-4 py-3 text-sm">
      {waiting.map((i) => i.organization.displayName).join(" and ")} invited you.{" "}
      <Link href={INVITATIONS_PATH} className="font-bold underline underline-offset-4">
        {waiting.length === 1 ? "Read the invitation" : "Read the invitations"}
      </Link>
    </div>
  );
}
