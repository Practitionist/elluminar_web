import { z } from "zod";

import { MAX_PICTURE_ALT, MAX_PICTURE_BYTES, PICTURE_MIME_ALLOWLIST } from "@/lib/learning/uploads";
import { slugSchema } from "@/lib/validation/tenant";

/** The course or project whose picture it is. */
export const pictureItemSchema = z.object({
  tenantSlug: slugSchema,
  itemType: z.enum(["COURSE", "PROJECT"]),
  itemId: z.uuid(),
});

export const requestPictureUploadSchema = pictureItemSchema.extend({
  filename: z.string().min(1).max(255),
  mime: z.enum(PICTURE_MIME_ALLOWLIST, { error: "Choose a JPG or PNG picture." }),
  sizeBytes: z
    .number()
    .int()
    .min(1)
    .max(MAX_PICTURE_BYTES, { error: "The picture must be 2 MB or smaller." }),
});

export const savePictureSchema = pictureItemSchema.extend({
  /** Left out to change only the words. */
  assetId: z.uuid().optional(),
  alt: z
    .string()
    .trim()
    .min(1, { error: "Say in a few words what the picture shows." })
    .max(MAX_PICTURE_ALT),
});
