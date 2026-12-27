"use server";

import { revalidatePath } from "next/cache";

import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { noteChange, refreshCatalogue } from "@/lib/moderation";
import { lockProduct } from "@/lib/product";
import { ActionError, rateLimit, tenantActionClient } from "@/lib/safe-action";
import {
  completeMediaUpload,
  createMediaUpload,
  deleteMediaAssetIfUnreferenced,
  isStorageConfigured,
  STORAGE_BUCKETS,
  UPLOAD_PROBLEM,
} from "@/lib/storage";
import {
  pictureItemSchema,
  requestPictureUploadSchema,
  savePictureSchema,
} from "@/lib/validation/picture";

const editorClient = tenantActionClient("content.edit");
const NOT_FOUND = "That course or project wasn't found.";

type Item = { itemType: "COURSE" | "PROJECT"; itemId: string };
type Ctx = { tenant: { id: string; slug: string }; session: { user: { id: string } } };

/**
 * Gives the browser an address to send the file to. The present picture stays until `savePicture`. Only for an approved
 * studio: what arrives at that address can be read by anyone at once, and is checked only when it is saved.
 */
export const requestPictureUpload = tenantActionClient("pictures.upload")
  .use(rateLimit("upload-presign"))
  .inputSchema(requestPictureUploadSchema)
  .action(async ({ parsedInput, ctx }) => {
    const { itemId, itemType, filename, mime, sizeBytes } = parsedInput;
    const own = await db.product.count({
      where: { id: itemId, type: itemType, organizationId: ctx.tenant.id },
    });
    if (own !== 1) throw new ActionError(NOT_FOUND);
    if (!isStorageConfigured()) throw new ActionError("File uploads aren't available right now.");
    const { assetId, uploadUrl } = await createMediaUpload({
      organizationId: ctx.tenant.id,
      uploadedById: ctx.session.user.id,
      bucket: STORAGE_BUCKETS.publicAssets,
      filename,
      mime,
      sizeBytes,
      kind: "IMAGE",
    });
    return { assetId, uploadUrl };
  });

/**
 * One change of a picture. It is online at once and on the staff list, and the file it replaces is deleted when nothing
 * else uses it. The product's row is held, so of two people saving at once each deletes the picture they replaced.
 */
async function changePicture(
  ctx: Ctx,
  { itemType, itemId }: Item,
  change: (
    tx: Prisma.TransactionClient,
    before: { thumbnailAssetId: string | null; thumbnailAlt: string | null },
  ) => Promise<{ thumbnailAssetId: string | null; thumbnailAlt: string | null }>,
) {
  const where = { id: itemId, type: itemType, organizationId: ctx.tenant.id };
  const replaced = await db.$transaction(async (tx) => {
    if (!(await lockProduct(tx, itemId, ctx.tenant.id))) throw new ActionError(NOT_FOUND);
    const before = await tx.product.findFirst({
      where,
      select: { thumbnailAssetId: true, thumbnailAlt: true },
    });
    if (!before) throw new ActionError(NOT_FOUND);
    const after = await change(tx, before);
    if (
      after.thumbnailAssetId === before.thumbnailAssetId &&
      after.thumbnailAlt === before.thumbnailAlt
    ) {
      return null;
    }
    await tx.product.update({ where, data: after });
    await noteChange(tx, {
      organizationId: ctx.tenant.id,
      actorId: ctx.session.user.id,
      item: itemType === "COURSE" ? { courseId: itemId } : { projectId: itemId },
      kinds: ["PICTURE"],
    });
    return after.thumbnailAssetId === before.thumbnailAssetId ? null : before.thumbnailAssetId;
  });
  // Before the old file goes: the cached lists still name it.
  refreshCatalogue(ctx.tenant.slug);
  revalidatePath(
    `/studio/${ctx.tenant.slug}/${itemType === "COURSE" ? "courses" : "projects"}/${itemId}`,
  );
  if (replaced) await deleteMediaAssetIfUnreferenced(replaced);
}

/** Takes the uploaded file as the picture, or changes only the words that describe the present one. */
export const savePicture = editorClient
  .inputSchema(savePictureSchema)
  .action(async ({ parsedInput, ctx }) => {
    const { assetId, alt } = parsedInput;
    if (!assetId) {
      await changePicture(ctx, parsedInput, async (_tx, { thumbnailAssetId }) => {
        if (!thumbnailAssetId) throw new ActionError("Choose a picture first.");
        return { thumbnailAssetId, thumbnailAlt: alt };
      });
      return { ok: true };
    }

    const bucket = STORAGE_BUCKETS.publicAssets;
    const uploadedById = ctx.session.user.id;
    const outcome = await completeMediaUpload({ assetId, uploadedById, bucket });
    if (outcome !== "ready") throw new ActionError(UPLOAD_PROBLEM[outcome]);
    try {
      await changePicture(ctx, parsedInput, async (tx) => {
        // Someone who works for two studios can't use a file of one in the other.
        const usable = await tx.mediaAsset.count({
          where: {
            id: assetId,
            organizationId: ctx.tenant.id,
            uploadedById,
            bucket,
            kind: "IMAGE",
            status: "READY",
          },
        });
        if (usable !== 1) throw new ActionError(UPLOAD_PROBLEM["not-found"]);
        return { thumbnailAssetId: assetId, thumbnailAlt: alt };
      });
    } catch (err) {
      // A finished file that nothing names would stay for ever.
      await deleteMediaAssetIfUnreferenced(assetId);
      throw err;
    }
    return { ok: true };
  });

/** Back to the colour pattern. */
export const removePicture = editorClient
  .inputSchema(pictureItemSchema)
  .action(async ({ parsedInput, ctx }) => {
    await changePicture(ctx, parsedInput, async () => ({
      thumbnailAssetId: null,
      thumbnailAlt: null,
    }));
    return { ok: true };
  });
