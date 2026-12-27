import "server-only";

import * as Sentry from "@sentry/nextjs";
import { createClient } from "@supabase/supabase-js";

import { env } from "@/env";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import {
  displayFilename,
  isInlineSafe,
  objectNameFor,
  sameMediaType,
} from "@/lib/learning/uploads";
import { isForeignKeyViolation } from "@/lib/prisma-error";
import { keptSince } from "@/lib/retention";
import { timeIsUp, type Until } from "@/lib/timed-steps";
import { uuidv7 } from "@/lib/uuid";

/**
 * Supabase Storage for non-video files (images, documents, submissions,
 * certificate PDFs). Buckets: public-assets (public read), uploads,
 * submissions, certificates (private, signed URLs).
 */

export const STORAGE_BUCKETS = {
  publicAssets: "public-assets",
  uploads: "uploads",
  submissions: "submissions",
  certificates: "certificates",
} as const;

export function isStorageConfigured() {
  return Boolean(env.NEXT_PUBLIC_SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);
}

function storageClient() {
  if (!isStorageConfigured()) {
    throw new Error(
      "Supabase Storage is not configured (set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY).",
    );
  }
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });
}

/**
 * Creates a MediaAsset row and a signed upload URL the browser PUTs to directly. The address is
 * signed first, so a storage fault leaves no row. The row names its object from the start: the
 * database refuses a SUPABASE asset without a path (`media_assets_storage_location`).
 */
export async function createMediaUpload(input: {
  organizationId?: string;
  uploadedById: string;
  bucket: (typeof STORAGE_BUCKETS)[keyof typeof STORAGE_BUCKETS];
  filename: string;
  mime: string;
  sizeBytes: number;
  kind: "IMAGE" | "DOCUMENT" | "VIDEO_SOURCE" | "ARCHIVE" | "CERT_PDF" | "OTHER";
}) {
  const id = uuidv7();
  const path = `${input.organizationId ?? "user"}/${id}/${objectNameFor(input.filename)}`;
  const { data, error } = await storageClient()
    .storage.from(input.bucket)
    // The API takes no type and no size here: the bucket's own limits hold for what arrives, `completeMediaUpload` for the rest.
    .createSignedUploadUrl(path);
  if (error) {
    Sentry.captureException(error, { tags: { vendor: "supabase-storage" } });
    throw new Error(`Storage presign failed: ${error.message}`);
  }

  await db.mediaAsset.create({
    data: {
      id,
      organizationId: input.organizationId,
      uploadedById: input.uploadedById,
      storage: "SUPABASE",
      bucket: input.bucket,
      path,
      filename: displayFilename(input.filename),
      mime: input.mime,
      sizeBytes: BigInt(input.sizeBytes),
      kind: input.kind,
      status: "UPLOADING",
    },
  });
  return { assetId: id, path, uploadUrl: data.signedUrl, token: data.token };
}

export type UploadCompletion =
  | "ready"
  /** No such upload, or not this caller's. */
  | "not-found"
  /** Nothing usable has been stored yet; the browser may still be sending it. */
  | "missing"
  /** What was stored is not what was announced. It has been discarded. */
  | "rejected";

/** What the uploader is told when an upload cannot be completed. */
export const UPLOAD_PROBLEM: Record<Exclude<UploadCompletion, "ready">, string> = {
  "not-found": "Upload not found.",
  missing: "Upload didn't complete — try attaching the file again.",
  rejected: "The uploaded file doesn't match the one you chose — try attaching it again.",
};

/**
 * UPLOADING → READY, once storage confirms what the browser sent. The size and type were
 * checked against the limits when the upload was requested, but only as claims; the
 * stored object must match them, or the asset becomes FAILED and the object is deleted.
 */
export async function completeMediaUpload(input: {
  assetId: string;
  uploadedById: string;
  bucket: string;
}): Promise<UploadCompletion> {
  const owned = { id: input.assetId, uploadedById: input.uploadedById, bucket: input.bucket };
  const asset = await db.mediaAsset.findFirst({
    where: owned,
    select: { path: true, status: true, mime: true, sizeBytes: true },
  });
  if (!asset) return "not-found";
  if (asset.status === "READY") return "ready";
  if (asset.status !== "UPLOADING" || !asset.path) return "missing";

  const files = storageClient().storage.from(input.bucket);
  const { data: stored, error } = await files.info(asset.path);
  if (error || !stored) {
    // Storage answers 400 or 404 for an object that never arrived; anything else is a fault.
    if (error?.status !== 400 && error?.status !== 404) {
      Sentry.captureException(error, { tags: { vendor: "supabase-storage" } });
    }
    return "missing";
  }

  const matches =
    stored.size !== undefined &&
    BigInt(stored.size) === asset.sizeBytes &&
    sameMediaType(stored.contentType ?? "", asset.mime);
  const moved = await db.mediaAsset.updateMany({
    where: { ...owned, status: "UPLOADING" },
    data: { status: matches ? "READY" : "FAILED" },
  });
  if (matches) {
    if (moved.count === 1) return "ready";
    // A second click finished first, or the asset was discarded meanwhile.
    const current = await db.mediaAsset.findFirst({ where: owned, select: { status: true } });
    return current?.status === "READY" ? "ready" : "missing";
  }
  const { error: removeError } = await files.remove([asset.path]);
  if (removeError) {
    Sentry.captureException(removeError, { tags: { vendor: "supabase-storage" } });
  }
  return "rejected";
}

/**
 * Deletes a MediaAsset and its stored object, but only when nothing else
 * references it — a file detached from one lesson may still back another lesson
 * or a learner submission.
 *
 * Returns whether the asset was actually removed.
 */
export async function deleteMediaAssetIfUnreferenced(assetId: string): Promise<boolean> {
  // Count and delete in one transaction so a concurrent attach can't land
  // between the two. The foreign key is the real arbiter: an insert referencing
  // this asset holds a key-share lock on the row, so a racing delete surfaces
  // as P2003 (the relation is Restrict by default) instead of orphaning it.
  let removed: { bucket: string | null; path: string | null } | null;
  try {
    removed = await db.$transaction(async (tx) => {
      const asset = await tx.mediaAsset.findUnique({
        where: { id: assetId },
        select: {
          bucket: true,
          path: true,
          _count: {
            select: {
              lessonResources: true,
              submissionFiles: true,
              productThumbnails: true,
              reportExports: true,
            },
          },
        },
      });
      if (!asset) return null;
      if (Object.values(asset._count).some((references) => references > 0)) return null;
      await tx.mediaAsset.delete({ where: { id: assetId } });
      return { bucket: asset.bucket, path: asset.path };
    });
  } catch (err) {
    // Someone attached the file while we were deciding — keep both.
    if (isForeignKeyViolation(err)) return false;
    throw err;
  }
  if (!removed) return false;

  // Storage cleanup strictly AFTER the row is gone. Removing the object first
  // would, on a failed delete, leave a surviving MediaAsset pointing at nothing.
  if (removed.bucket && removed.path && isStorageConfigured()) {
    const { error } = await storageClient().storage.from(removed.bucket).remove([removed.path]);
    // The record is already deleted; a stubborn object is a storage-side leak to
    // log, not a reason to resurrect the row.
    if (error) Sentry.captureException(error, { tags: { vendor: "supabase-storage" } });
  }
  return true;
}

const UNFINISHED_BATCH = 100;
const UNFINISHED_BATCHES = 10;

/**
 * Removes uploads that never became usable within a day: the stored object, then the row. Each batch is
 * claimed as DELETED first, so an upload that is being confirmed at this moment is either kept whole or removed
 * whole. When storage fails, the rows stay DELETED and the next run tries again. An upload address works for two hours,
 * so nothing can arrive afterwards.
 */
export async function clearUnfinishedUploads(now = new Date(), until: Until = Infinity) {
  const unfinishedUploadsCleared = await removeFiles({
    status: { in: ["UPLOADING", "FAILED", "DELETED"] },
    createdAt: { lt: keptSince("unfinishedUploads", now) },
  }, until);
  return { unfinishedUploadsCleared };
}

/** The files a person handed in that have been given up (DELETED), however new they are. False when some are left. */
export async function removeFilesOf(userId: string): Promise<boolean> {
  const given = { uploadedById: userId, status: "DELETED" } as const;
  await removeFiles(given);
  return (await db.mediaAsset.count({ where: given })) === 0;
}

/** Deletes the stored objects that match, then their rows. A row that something names is kept whatever its status says. */
async function removeFiles(given: Prisma.MediaAssetWhereInput, until: Until = Infinity): Promise<number> {
  let removed = 0;
  if (!isStorageConfigured()) return removed;
  const where = {
    ...given,
    storage: "SUPABASE",
    lessonResources: { none: {} },
    submissionFiles: { none: {} },
    productThumbnails: { none: {} },
    reportExports: { none: {} },
  } satisfies Prisma.MediaAssetWhereInput;

  for (let i = 0; i < UNFINISHED_BATCHES; i += 1) {
    if (timeIsUp(until)) break;
    const found = await db.mediaAsset.findMany({
      where,
      orderBy: { createdAt: "asc" },
      take: UNFINISHED_BATCH,
      select: { id: true },
    });
    if (found.length === 0) break;
    const ids = found.map((a) => a.id);
    await db.mediaAsset.updateMany({
      where: { ...where, id: { in: ids } },
      data: { status: "DELETED" },
    });
    const claimed = await db.mediaAsset.findMany({
      where: { id: { in: ids }, status: "DELETED" },
      select: { id: true, bucket: true, path: true },
    });
    for (const [bucket, assets] of Map.groupBy(claimed, (a) => a.bucket)) {
      const paths = assets.flatMap((a) => a.path ?? []);
      if (bucket && paths.length > 0) {
        const { error } = await storageClient().storage.from(bucket).remove(paths);
        if (error) throw new Error(`Storage remove failed: ${error.message}`);
      }
      const { count } = await db.mediaAsset.deleteMany({
        where: { id: { in: assets.map((a) => a.id) }, status: "DELETED" },
      });
      removed += count;
    }
    if (found.length < UNFINISHED_BATCH) break;
  }
  return removed;
}

/**
 * Read URL: signed for private buckets (submissions, certificates). Only PDFs and images
 * open in the browser; any other file, HTML and SVG included, is sent as a download.
 */
export async function getSignedReadUrl(assetId: string, expiresInSeconds = 60 * 10) {
  const asset = await db.mediaAsset.findUniqueOrThrow({ where: { id: assetId } });
  if (!asset.bucket || !asset.path) throw new Error("Asset has no storage path");
  const options = isInlineSafe(asset.mime) ? undefined : { download: displayFilename(asset.filename) };

  if (asset.bucket === STORAGE_BUCKETS.publicAssets) {
    const { data } = storageClient().storage.from(asset.bucket).getPublicUrl(asset.path, options);
    return data.publicUrl;
  }
  const { data, error } = await storageClient()
    .storage.from(asset.bucket)
    .createSignedUrl(asset.path, expiresInSeconds, options);
  if (error) {
    Sentry.captureException(error, { tags: { vendor: "supabase-storage" } });
    throw new Error(`Signed URL failed: ${error.message}`);
  }
  return data.signedUrl;
}

/**
 * Server-side upload (generated PDFs: certificates, invoices, statements). The row is written
 * first, so a stored object always has one, and is READY only once the object is stored.
 */
export async function uploadBufferAsAsset(input: {
  organizationId?: string;
  bucket: (typeof STORAGE_BUCKETS)[keyof typeof STORAGE_BUCKETS];
  filename: string;
  mime: string;
  buffer: Buffer | Uint8Array;
  kind: "CERT_PDF" | "DOCUMENT" | "OTHER";
}) {
  const id = uuidv7();
  const path = `${input.organizationId ?? "platform"}/${id}/${objectNameFor(input.filename)}`;
  await db.mediaAsset.create({
    data: {
      id,
      organizationId: input.organizationId,
      storage: "SUPABASE",
      bucket: input.bucket,
      path,
      filename: displayFilename(input.filename),
      mime: input.mime,
      sizeBytes: BigInt(input.buffer.byteLength),
      kind: input.kind,
      status: "UPLOADING",
    },
  });
  const { error } = await storageClient()
    .storage.from(input.bucket)
    .upload(path, input.buffer, { contentType: input.mime, upsert: true });
  if (error) {
    Sentry.captureException(error, { tags: { vendor: "supabase-storage" } });
    await db.mediaAsset.update({ where: { id }, data: { status: "FAILED" } });
    throw new Error(`Storage upload failed: ${error.message}`);
  }

  return db.mediaAsset.update({ where: { id }, data: { status: "READY" } });
}
