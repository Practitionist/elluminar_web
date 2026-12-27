import { stopEmail } from "@/lib/notices/choices";
import { readStopToken, stopRoute } from "@/lib/notices/stop-links";

/**
 * The button of `/unsubscribe/<token>`, and of the mail program. A link we made always gets the same answer, whether or not
 * the account is still there.
 */
export const { GET, POST } = stopRoute("/unsubscribe", async (token) => {
  const subject = readStopToken(token);
  if (!subject) return false;
  await stopEmail(subject);
  return true;
});
