import { stopInvitationReminders } from "@/lib/auth/organizations";
import { readStopLink } from "@/lib/enterprise/invitation-links";
import { stopRoute } from "@/lib/notices/stop-links";

/**
 * The button of `/invitation-reminders/<token>`, and of the mail program. A link we made always gets the same answer,
 * whatever has become of the invitation.
 */
export const { GET, POST } = stopRoute("/invitation-reminders", async (token) => {
  const invitationId = readStopLink(token);
  if (!invitationId) return false;
  await stopInvitationReminders(invitationId);
  return true;
});
