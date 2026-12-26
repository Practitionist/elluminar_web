import { stopInvitationReminders } from "@/lib/auth/organizations";
import { readStopLink } from "@/lib/enterprise/invitation-links";
import { readBodyCapped } from "@/lib/http-guards";

/**
 * The button of `/invitation-reminders/<token>`. Only a POST acts. The signed link is the whole
 * permission, so there is no session to check, and a link we made always gets the same answer,
 * whatever has become of the invitation.
 */
export async function POST(request: Request) {
  const body = await readBodyCapped(request, 2_048);
  const invitationId = readStopLink(new URLSearchParams(body ?? "").get("token") ?? "");
  if (!invitationId) return new Response("This link doesn't work.", { status: 400 });
  await stopInvitationReminders(invitationId);
  // Relative, and 303, so the browser opens the answer with a GET.
  return new Response(null, {
    status: 303,
    headers: { Location: "/invitation-reminders/stopped", "Cache-Control": "no-store" },
  });
}
