import { z } from "zod";

/** Two-digit GST state code (01 to 38, and 97 for other territory), as in the first digits of a GSTIN. */
export const gstStateCodeSchema = z
  .string()
  .trim()
  .regex(/^(0[1-9]|[12]\d|3[0-8]|97)$/, "Pick a state.");

export const gstinSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, "Enter a valid 15-character GSTIN.");

/** A GSTIN names its state, so it wins over a separately chosen one. */
export function billingState(input: { gstin?: string; stateCode?: string }): string | null {
  return input.gstin?.slice(0, 2) ?? input.stateCode ?? null;
}
