import { z } from "zod";

import { readBodyCapped } from "@/lib/http-guards";
import { confirmEntries, ENTRIES_PER_FORM } from "@/lib/interests/entries";

const idsSchema = z.array(z.uuid()).max(ENTRIES_PER_FORM);

/**
 * The button of `/notify-me/<token>`. The signed token is the whole permission: it proves the address, and only entries of the
 * same address are confirmed, whatever ids come with it. It leads back to the page, which says what is confirmed now and shows
 * what is still open.
 */
export async function POST(request: Request) {
  const form = new URLSearchParams((await readBodyCapped(request, 8_192)) ?? "");
  const token = form.get("token") ?? "";
  const ids = idsSchema.safeParse(form.getAll("entry"));
  if (!ids.success || !(await confirmEntries(token, ids.data))) {
    return new Response("This link doesn't work.", { status: 400 });
  }
  return new Response(null, {
    status: 303,
    headers: { Location: `/notify-me/${encodeURIComponent(token)}`, "Cache-Control": "no-store" },
  });
}
