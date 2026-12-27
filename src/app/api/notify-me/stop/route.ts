import { stopEntry } from "@/lib/interests/entries";
import { stopRoute } from "@/lib/notices/stop-links";

/**
 * The button of `/notify-me/stop/<token>`, and of the mail program. A link we made always gets the same answer, whatever has
 * become of the entry.
 */
export const { GET, POST } = stopRoute("/notify-me/stop", stopEntry);
