import { z } from "zod";

/**
 * A link somebody typed that the app later renders as an `href`. `z.url()` alone accepts any
 * scheme, `javascript:` and `data:` included, so every such field uses this instead.
 */
export const httpUrlSchema = z
  .url({ protocol: /^https?$/, error: "Enter a link that starts with http:// or https://." })
  .max(2000);

/** The same for an optional form field, where an empty input arrives as "". */
export const optionalHttpUrlSchema = httpUrlSchema.optional().or(z.literal(""));
