import { readBodyCapped } from "@/lib/http-guards";
import { takeCopy } from "@/lib/privacy/copy-link";

/**
 * The button of `/data-copy/<token>`. Only a POST hands out the copy, because link scanners open links. The signed token is the
 * whole permission: whoever has it may be unable to sign in.
 */
export async function POST(request: Request) {
  const form = new URLSearchParams((await readBodyCapped(request, 2_048)) ?? "");
  const copy = await takeCopy(form.get("token") ?? "");
  if (!copy) return new Response(null, { status: 303, headers: { Location: "/data-copy/ended", "Cache-Control": "no-store" } });
  return new Response(copy.text, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${copy.filename}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
