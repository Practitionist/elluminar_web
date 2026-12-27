import { createHash } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { db } from "@/lib/db";
import { MAX_WEBHOOK_BODY_BYTES, readBodyCapped } from "@/lib/http-guards";
import {
  captureExceptionThrottled,
  captureMessageThrottled,
} from "@/lib/observability/throttled-capture";
import { getVideoHost } from "@/lib/video";
import { syncVideo } from "@/lib/video/assets";

/**
 * The video host says that something happened to a video. Refused unless it is signed, kept in `WebhookEvent`, and handled
 * once: a repeat of an event that was handled changes nothing. The content is never believed: it only says which video
 * to ask the host about. If this fails, the sweeper asks within 15 minutes (`sweepVideos`).
 */
export async function POST(request: NextRequest) {
  const host = getVideoHost();
  if (!host?.canReadEvents()) {
    return NextResponse.json({ error: "webhook not configured" }, { status: 503 });
  }
  const rawBody = await readBodyCapped(request, MAX_WEBHOOK_BODY_BYTES);
  if (rawBody === null) {
    return NextResponse.json({ error: "payload too large" }, { status: 413 });
  }
  const event = host.readEvent(rawBody, request.headers);
  if (!event) {
    captureMessageThrottled(
      "video-webhook:bad-signature",
      "video webhook signature verification failed",
      { level: "warning", tags: { webhook: "video" } },
    );
    return NextResponse.json({ error: "invalid signature" }, { status: 401 });
  }

  // The host sends no id for an event. A repeat has the same body.
  const key = {
    provider: host.provider,
    eventRef: `body:${createHash("sha256").update(rawBody).digest("hex")}`,
  };
  const existing = await db.webhookEvent.findUnique({ where: { provider_eventRef: key } });
  if (existing?.status === "PROCESSED" || existing?.status === "SKIPPED") {
    return NextResponse.json({ ok: true, deduped: true });
  }
  const now = new Date();
  const { id } = await db.webhookEvent.upsert({
    where: { provider_eventRef: key },
    update: { attempts: { increment: 1 }, status: "PROCESSING", lastAttemptedAt: now },
    create: {
      ...key,
      eventType: "video",
      signatureValid: true,
      rawBody,
      status: "PROCESSING",
      attempts: 1,
      lastAttemptedAt: now,
    },
  });

  try {
    const video = event.videoRef
      ? await db.videoAsset.findUnique({
          where: {
            provider_providerVideoRef: { provider: host.provider, providerVideoRef: event.videoRef },
          },
          select: { id: true },
        })
      : null;
    if (video) await syncVideo(video.id);
    await db.webhookEvent.update({
      where: { id },
      // Another copy of this app may use the same account, and a removed video can still be reported.
      data: video
        ? { status: "PROCESSED", processedAt: new Date(), error: null }
        : { status: "SKIPPED", processedAt: new Date(), error: "not a video of this database" },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    captureExceptionThrottled("video-webhook:failed", err, {
      tags: { webhook: "video" },
      extra: { webhookEventId: id },
    });
    await db.webhookEvent.update({
      where: { id },
      data: { status: "FAILED", error: err instanceof Error ? err.message : String(err) },
    });
    return NextResponse.json({ error: "processing failed" }, { status: 500 });
  }
}
