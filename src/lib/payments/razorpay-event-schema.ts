import { z } from "zod";

/**
 * The parts of a Razorpay webhook body that we read, validated rather than
 * cast. Every field keeps the optionality the handlers already cope with, so a
 * well-formed event parses exactly as before; what changes is that a field of
 * the wrong type (an amount sent as a string, an id as a number) is caught here
 * instead of failing deep in a handler and being retried forever.
 *
 * Objects are loose: Razorpay adds fields without notice, and the raw entity is
 * stored on our rows as received.
 */

const id = z.string().min(1);
const minorAmount = z.number().int().nonnegative();

const paymentEntity = z.looseObject({
  id: id.optional(),
  order_id: z.string().nullish(),
  amount: minorAmount.optional(),
  currency: z.string().optional(),
  method: z.string().optional(),
  // Why an attempt failed. Only kept for support, so a bad one fails nothing.
  error_code: z.string().nullish().catch(undefined),
  error_description: z.string().nullish().catch(undefined),
});

const orderEntity = z.looseObject({
  id: id.optional(),
  amount_paid: minorAmount.optional(),
  currency: z.string().optional(),
});

const refundEntity = z.looseObject({
  id: id.optional(),
  payment_id: z.string().optional(),
  status: z.string().optional(),
  // Razorpay sends an empty notes object as `[]`.
  notes: z.union([z.record(z.string(), z.unknown()), z.array(z.unknown())]).optional(),
});

const subscriptionEntity = z.looseObject({
  id: id.optional(),
  status: z.string().optional(),
  current_start: z.number().nullish(),
  current_end: z.number().nullish(),
  paid_count: z.number().nullish(),
});

const disputeEntity = z.looseObject({
  id: id.optional(),
  payment_id: z.string().optional(),
  amount: minorAmount.optional(),
  amount_deducted: minorAmount.nullish(),
  currency: z.string().optional(),
  reason_code: z.string().nullish(),
  reason_description: z.string().nullish(),
  respond_by: z.number().nullish(),
  phase: z.string().nullish(),
});

const wrapped = <T extends z.ZodType>(entity: T) => z.looseObject({ entity: entity.optional() });

export const razorpayEventSchema = z.looseObject({
  event: z.string().min(1),
  /** When Razorpay created the event, in Unix seconds. Only disputes read it, so a bad one fails nothing. */
  created_at: z.number().int().positive().optional().catch(undefined),
  payload: z
    .looseObject({
      payment: wrapped(paymentEntity).optional(),
      order: wrapped(orderEntity).optional(),
      refund: wrapped(refundEntity).optional(),
      subscription: wrapped(subscriptionEntity).optional(),
      dispute: wrapped(disputeEntity).optional(),
    })
    .optional(),
});

export type RazorpayEventPayload = z.infer<typeof razorpayEventSchema>;

/** Parses a webhook body. A failure carries a short reason fit for the event row. */
export function parseRazorpayEvent(
  body: unknown,
): { ok: true; payload: RazorpayEventPayload } | { ok: false; reason: string } {
  const result = razorpayEventSchema.safeParse(body);
  if (result.success) return { ok: true, payload: result.data };
  const issues = result.error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("; ");
  return { ok: false, reason: `unrecognised payload (${issues})` };
}
