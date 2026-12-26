import { createHash } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { markSkipped, runRazorpayEvent } from "@/lib/commerce/razorpay-events";
import { db } from "@/lib/db";
import { MAX_WEBHOOK_BODY_BYTES, readBodyCapped } from "@/lib/http-guards";
import { captureMessageThrottled } from "@/lib/observability/throttled-capture";
import { getPaymentProvider } from "@/lib/payments";
import { parseRazorpayEvent } from "@/lib/payments/razorpay-event-schema";

/**
 * Razorpay webhook — the source of truth for payment state.
 * Signature-verified, idempotent via WebhookEvent (x-razorpay-event-id;
 * body-hash fallback so redeliveries without the header still dedupe).
 *
 * Processing is inline on purpose. A 5xx makes Razorpay redeliver (backoff,
 * 24h), which is the first line of recovery; acknowledging before processing
 * would throw that away. Handlers are idempotent, so a redelivery racing the
 * original is harmless. What Razorpay stops retrying, the sweeper picks up
 * (`retryFailedRazorpayEvents`).
 */
export async function POST(request: NextRequest) {
  const rawBody = await readBodyCapped(request, MAX_WEBHOOK_BODY_BYTES);
  if (rawBody === null) {
    return NextResponse.json({ error: "payload too large" }, { status: 413 });
  }
  const signature = request.headers.get("x-razorpay-signature") ?? "";
  const eventRef =
    request.headers.get("x-razorpay-event-id") ??
    `body:${createHash("sha256").update(rawBody).digest("hex")}`;

  const provider = getPaymentProvider();
  const signatureValid = provider.verifyWebhookSignature(rawBody, signature);
  if (!signatureValid) {
    // Anyone can post here, so this is throttled: one report per window, with
    // the count of the ones it stood for.
    captureMessageThrottled(
      "razorpay-webhook:bad-signature",
      "razorpay webhook signature verification failed",
      {
        level: "warning",
        tags: { webhook: "razorpay" },
      },
    );
    return NextResponse.json({ error: "invalid signature" }, { status: 401 });
  }

  const mode = provider.mode();
  if (!mode) {
    // The secret is set but the API keys are not: nothing can be settled. 5xx keeps Razorpay retrying.
    return NextResponse.json({ error: "payments are not configured" }, { status: 503 });
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    body = undefined;
  }
  const parsed =
    body === undefined
      ? ({ ok: false, reason: "body is not JSON" } as const)
      : parseRazorpayEvent(body);
  const claimedType = (body as { event?: unknown } | undefined)?.event;
  const eventType = parsed.ok
    ? parsed.payload.event
    : typeof claimedType === "string"
      ? claimedType.slice(0, 100)
      : "unknown";

  const existing = await db.webhookEvent.findUnique({
    where: { provider_eventRef: { provider: "RAZORPAY", eventRef } },
  });
  if (existing?.status === "PROCESSED" || existing?.status === "SKIPPED") {
    return NextResponse.json({ ok: true, deduped: true });
  }
  const event = await db.webhookEvent.upsert({
    where: {
      provider_eventRef: { provider: "RAZORPAY", eventRef },
    },
    update: { attempts: { increment: 1 }, status: "PROCESSING", lastAttemptedAt: new Date() },
    create: {
      provider: "RAZORPAY",
      mode,
      eventRef,
      eventType,
      signatureValid,
      rawBody,
      status: "PROCESSING",
      attempts: 1,
      lastAttemptedAt: new Date(),
    },
  });

  if (!parsed.ok) {
    // Signed by Razorpay but not a shape we understand. A retry would bring the
    // same bytes, so this is recorded and acknowledged, never retried — but it
    // means our schema is behind theirs, so it is reported.
    await markSkipped(event.id, parsed.reason);
    captureMessageThrottled(
      "razorpay-webhook:unrecognised",
      "razorpay webhook payload not recognised",
      {
        level: "warning",
        tags: { webhook: "razorpay", eventType },
        extra: { webhookEventId: event.id, reason: parsed.reason },
      },
    );
    return NextResponse.json({ ok: true, skipped: true });
  }

  const outcome = await runRazorpayEvent(event.id, parsed.payload, {
    attempts: event.attempts,
    mode,
  });
  if (!outcome.ok && outcome.retryable) {
    // 5xx so Razorpay redelivers.
    return NextResponse.json({ error: "processing failed" }, { status: 500 });
  }
  // Processed, skipped, or a permanent failure (recorded and alerted): 2xx
  // either way, so one unprocessable event cannot get the endpoint disabled.
  return NextResponse.json({ ok: outcome.ok });
}
