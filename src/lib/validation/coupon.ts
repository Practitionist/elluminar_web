import { z } from "zod";

/** A coupon code as a student types it. Whether it exists is never answered here. */
export const couponCodeSchema = z.string().trim().min(1, "Enter a code.").max(40);
