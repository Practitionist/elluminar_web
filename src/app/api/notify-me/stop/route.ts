import { z } from "zod";

import { stopEntries } from "@/lib/interests/entries";
import { stopRoute } from "@/lib/notices/stop-links";

/**
 * The buttons of `/notify-me/stop/<token>`: one entry, or everything. The mail program's own button names no entry, so it
 * ends everything. A link we made always gets the same answer, whatever has become of the entries.
 */
export const { GET, POST } = stopRoute("/notify-me/stop", async (token, form) => {
  const entry = form.get("entry");
  if (entry === null) return stopEntries(token);
  const id = z.uuid().safeParse(entry);
  return id.success && stopEntries(token, id.data);
});
