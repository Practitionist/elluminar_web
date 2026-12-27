import { signedInUserId } from "@/lib/auth/session";
import { countUnread } from "@/lib/notices";

/** How many notices are unread. The bell of an open page asks once a minute. */
export async function GET() {
  const userId = await signedInUserId();
  if (!userId) return new Response(null, { status: 401 });
  return Response.json(await countUnread(userId), { headers: { "Cache-Control": "private, no-store" } });
}
