import { z } from "zod";

import { isPlatformAdmin } from "@/lib/auth/roles";
import { getSession } from "@/lib/auth/session";
import { buildIcs } from "@/lib/calendar";
import { hasConfirmedAdulthood } from "@/lib/consent/gate";
import { findCalendarEvent } from "@/lib/learning/calendar-access";

/** `/api/calendar/class/<live session id>`, `/api/calendar/kickoff/<run id>` and `/api/calendar/defense/<run id>`: an .ics download. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ kind: string; id: string }> },
) {
  const { kind, id } = await params;
  const session = await getSession();
  if (!session || !hasConfirmedAdulthood(session.user)) {
    return new Response("Sign in to add this to your calendar.", { status: 401 });
  }
  const event = z.uuid().safeParse(id).success
    ? await findCalendarEvent(kind, id, session.user.id, {
        isPlatformAdmin: isPlatformAdmin(session.user.role),
      })
    : null;
  // The same answer for "no such event" and "not yours".
  if (!event) return new Response("Not found.", { status: 404 });
  return new Response(buildIcs(event), {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${event.uid}.ics"`,
      "Cache-Control": "private, no-store",
    },
  });
}
