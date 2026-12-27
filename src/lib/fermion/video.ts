import "server-only";

import { db } from "@/lib/db";
import { fermionFetch } from "@/lib/fermion/client";

/**
 * No video has Fermion as its provider: the value left the database (issue #113, decision 0011), so nothing is uploaded
 * and every lesson plays from its own link. The rest of this file goes when the video work replaces it (issue #45).
 */

export async function markUploadedAndProcess(videoAssetId: string) {
  const asset = await db.videoAsset.findUniqueOrThrow({ where: { id: videoAssetId } });
  if (!asset.providerVideoRef) throw new Error("Video has no provider reference");

  await fermionFetch("start-processing-uploaded-video", {
    videoId: asset.providerVideoRef,
  });

  return db.videoAsset.update({
    where: { id: videoAssetId },
    data: { status: "PROCESSING" },
  });
}

type SignedPlaybackResponse = {
  m3u8Url?: string;
  playbackUrl?: string;
  drm?: unknown;
  [key: string]: unknown;
};

/** Short-lived signed playback data — call per view session, never cache long. */
export async function getVideoPlayback(videoAssetId: string) {
  const asset = await db.videoAsset.findUniqueOrThrow({ where: { id: videoAssetId } });

  if (asset.provider === "EXTERNAL") {
    // Dev/testing escape hatch: playbackUrl is a directly playable URL.
    return { kind: "external" as const, url: asset.playbackUrl ?? null };
  }

  if (asset.status !== "READY") {
    return { kind: "pending" as const, status: asset.status };
  }
  const data = await fermionFetch<SignedPlaybackResponse>(
    "get-signed-url-data-for-recorded-videos",
    { videoId: asset.providerVideoRef },
  );
  return { kind: "fermion" as const, data };
}
