import { z } from "zod";

export const REFUSAL_MIN = 10;
export const REFUSAL_MAX = 1000;

/** Why a refund is refused. The student reads exactly this, so it holds no notes for staff. */
export const refundRefusalSchema = z
  .string()
  .trim()
  .min(REFUSAL_MIN, { message: "Say why, in a sentence the student understands." })
  .max(REFUSAL_MAX);
