import { NextResponse, type NextRequest } from "next/server";

import { type Intake, receiveChatEvent } from "@/lib/chat/events";
import { MAX_WEBHOOK_BODY_BYTES, readBodyCapped } from "@/lib/http-guards";
import { captureMessageThrottled } from "@/lib/observability/throttled-capture";

const STATUS: Record<Intake, number> = {
  off: 503,
  "bad-signature": 401,
  "bad-payload": 400,
  ignored: 200,
  handled: 200,
};

/** What the chat service reports: a message, a deletion, someone who has read. See `src/lib/chat/events.ts`. */
export async function POST(request: NextRequest) {
  const rawBody = await readBodyCapped(request, MAX_WEBHOOK_BODY_BYTES);
  if (rawBody === null) return NextResponse.json({ error: "payload too large" }, { status: 413 });
  const result = await receiveChatEvent(rawBody, request.headers.get("x-signature") ?? "");
  if (result === "bad-signature" || result === "bad-payload") {
    // Anyone can post here: one report per window, not one per request.
    captureMessageThrottled(`chat-webhook:${result}`, `chat webhook refused: ${result}`, {
      level: "warning",
      tags: { webhook: "chat" },
    });
  }
  return NextResponse.json({ result }, { status: STATUS[result] });
}
