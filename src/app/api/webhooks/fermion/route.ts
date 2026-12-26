import crypto from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { env } from "@/env";
import { db } from "@/lib/db";
import { markVideoReady } from "@/lib/fermion/video";
import { constantTimeEqual, MAX_WEBHOOK_BODY_BYTES, readBodyCapped } from "@/lib/http-guards";
import {
  captureExceptionThrottled,
  captureMessageThrottled,
} from "@/lib/observability/throttled-capture";

/**
 * Fermion webhook intake. Every event lands in WebhookEvent first (idempotent
 * on provider+eventRef), then is processed. Unknown event types are stored and
 * SKIPPED — never 500 on novelty.
 *
 * Fails closed: with no secret configured there is no way to tell Fermion from
 * anyone else, and this endpoint can flip a video to READY or FAILED. An
 * unverifiable request is refused, not processed.
 */
export async function POST(request: NextRequest) {
  if (!env.FERMION_WEBHOOK_SECRET) {
    return NextResponse.json({ error: "webhook not configured" }, { status: 503 });
  }
  const rawBody = await readBodyCapped(request, MAX_WEBHOOK_BODY_BYTES);
  if (rawBody === null) {
    return NextResponse.json({ error: "payload too large" }, { status: 413 });
  }

  const signature =
    request.headers.get("x-fermion-signature") ?? request.headers.get("fermion-signature") ?? "";
  const expected = crypto
    .createHmac("sha256", env.FERMION_WEBHOOK_SECRET)
    .update(rawBody)
    .digest("hex");
  const signatureValid = signature.length > 0 && constantTimeEqual(signature, expected);
  if (!signatureValid) {
    // Anyone can post here: one report per window, not one per request.
    captureMessageThrottled(
      "fermion-webhook:bad-signature",
      "fermion webhook signature verification failed",
      {
        level: "warning",
        tags: { webhook: "fermion" },
      },
    );
    return NextResponse.json({ error: "invalid signature" }, { status: 401 });
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  const eventType = String(payload.event ?? payload.type ?? "unknown");
  const eventRef = String(
    payload.eventId ?? payload.id ?? crypto.createHash("sha256").update(rawBody).digest("hex"),
  );

  // Idempotency: first writer wins; replays acknowledge without reprocessing.
  const existing = await db.webhookEvent.findUnique({
    where: { provider_eventRef: { provider: "FERMION", eventRef } },
  });
  if (existing && existing.status === "PROCESSED") {
    return NextResponse.json({ ok: true, deduped: true });
  }

  const event =
    existing ??
    (await db.webhookEvent.create({
      data: {
        provider: "FERMION",
        eventRef,
        eventType,
        signatureValid,
        rawBody,
      },
    }));

  try {
    const data = (payload.data ?? payload) as Record<string, unknown>;

    if (
      eventType.includes("video") &&
      String(data.status ?? "")
        .toLowerCase()
        .includes("ready")
    ) {
      const videoRef = String(data.videoId ?? data.videoRef ?? "");
      const playbackUrl = [data.m3u8Url, data.playbackUrl].find(
        (u): u is string => typeof u === "string" && u.length > 0,
      );
      if (videoRef) await markVideoReady(videoRef, playbackUrl);
    } else if (eventType.includes("video") && data.videoId) {
      // processing progress / failures — reconcile status conservatively
      const status = String(data.status ?? "").toLowerCase();
      if (status.includes("fail")) {
        await db.videoAsset.updateMany({
          where: { provider: "FERMION", providerVideoRef: String(data.videoId) },
          data: { status: "FAILED" },
        });
      }
    }

    await db.webhookEvent.update({
      where: { id: event.id },
      data: { status: "PROCESSED", processedAt: new Date(), attempts: { increment: 1 } },
    });
  } catch (err) {
    captureExceptionThrottled(`fermion-webhook:failed:${eventType.slice(0, 60)}`, err, {
      tags: { webhook: "fermion", eventType },
      extra: { webhookEventId: event.id },
    });
    await db.webhookEvent.update({
      where: { id: event.id },
      data: {
        status: "FAILED",
        attempts: { increment: 1 },
        error: err instanceof Error ? err.message : String(err),
      },
    });
    // Non-2xx so the sender redelivers; the event is kept as FAILED either way.
    return NextResponse.json({ error: "processing failed" }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
