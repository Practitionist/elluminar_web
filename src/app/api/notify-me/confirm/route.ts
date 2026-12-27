import { z } from "zod";

import { readBodyCapped } from "@/lib/http-guards";
import { confirmEntries } from "@/lib/interests/entries";

const idsSchema = z.array(z.uuid()).max(50);

/**
 * The button of `/notify-me/<token>`. The signed token is the whole permission: it proves the address, and only entries of the
 * same address are confirmed, whatever ids come with it. A link we made always gets the same answer.
 */
export async function POST(request: Request) {
  const form = new URLSearchParams((await readBodyCapped(request, 8_192)) ?? "");
  const ids = idsSchema.safeParse(form.getAll("entry"));
  if (!ids.success || !(await confirmEntries(form.get("token") ?? "", ids.data))) {
    return new Response("This link doesn't work.", { status: 400 });
  }
  return new Response(null, {
    status: 303,
    headers: { Location: "/notify-me/confirmed", "Cache-Control": "no-store" },
  });
}
