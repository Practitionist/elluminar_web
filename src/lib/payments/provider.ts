import "server-only";

import type { PaymentMethod, ProviderMode } from "@/generated/prisma/enums";

/**
 * Payment provider abstraction (Razorpay). No provider types leak past this
 * interface; our Order/Payment/Refund rows are the source of truth.
 */

const PAYMENT_METHODS: Record<string, PaymentMethod> = {
  card: "CARD",
  upi: "UPI",
  netbanking: "NETBANKING",
  emi: "EMI",
  cardless_emi: "EMI",
  wallet: "WALLET",
  bank_transfer: "BANK_TRANSFER",
};

/** The provider's lower-case method name as our enum; anything unlisted is OTHER. */
export function toPaymentMethod(method: string | null | undefined): PaymentMethod | undefined {
  if (!method) return undefined;
  return PAYMENT_METHODS[method] ?? "OTHER";
}

export type CreateCheckoutInput = {
  orderId: string;
  amountMinor: bigint;
  currency: string;
  buyer: { email: string; name?: string | null; phone?: string | null };
  notes?: Record<string, string>;
};

export type CreateCheckoutResult = {
  providerOrderRef: string;
  /** Data the client needs to open the provider's checkout UI. */
  clientPayload: Record<string, unknown>;
};

export type RefundInput = {
  providerPaymentRef: string;
  amountMinor: bigint;
  /**
   * Our Refund.id. Sent as the provider's idempotency key and in notes, so a
   * retried call can never refund twice and a refund whose response we lost can
   * be found again with `findRefund`.
   */
  refundId: string;
  notes?: Record<string, string>;
};

export type ProviderRefund = {
  providerRefundRef: string;
  /** `pending` = accepted, not yet settled to the customer. */
  status: "pending" | "processed" | "failed";
  raw: unknown;
};

/** One refund as the provider lists it under a payment, whoever made it. */
export type ProviderPaymentRefund = {
  providerRefundRef: string;
  /** Our Refund.id, when we sent it. */
  refundId: string | null;
  status: ProviderRefund["status"];
  amountMinor: bigint;
  currency: string;
};

/** The provider's own record of an order — the only trusted source for "was it paid, and how much". */
export type ProviderOrder = {
  providerOrderRef: string;
  status: "created" | "attempted" | "paid";
  amountMinor: bigint;
  amountPaidMinor: bigint;
  currency: string;
};

export type ProviderDisputeFacts = {
  /** The provider's own word: open, under_review, won, lost or closed. */
  status: string;
  deductedMinor: bigint;
  /** Refunded on the whole payment, by us or in the provider's dashboard. */
  refundedMinor: bigint;
};

/**
 * The provider answered and said no. Distinct from a timeout or 5xx, where the
 * request may or may not have gone through and the caller must not assume
 * either.
 */
export class ProviderRejectedError extends Error {
  constructor(
    message: string,
    readonly raw?: unknown,
    /**
     * `idempotency-key-reused`: the provider already processed a different
     * request under this refund's key. The refund may exist; look it up before
     * calling it failed.
     */
    readonly reason?: "idempotency-key-reused",
  ) {
    super(message);
    this.name = "ProviderRejectedError";
  }
}

/**
 * The provider did not answer in time. Like a 5xx, the request may or may not
 * have taken effect: a caller must treat this as "unknown", never as a refusal.
 */
export class ProviderTimeoutError extends Error {
  constructor(operation: string, ms: number) {
    super(`Payment provider did not answer ${operation} within ${ms} ms.`);
    this.name = "ProviderTimeoutError";
  }
}

/**
 * Bounds a provider call. The underlying request is not aborted (the SDK
 * exposes no signal), but nothing waits on it any longer.
 */
export async function withProviderTimeout<T>(
  operation: string,
  call: () => Promise<T>,
  ms: number,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ProviderTimeoutError(operation, ms)), ms);
  });
  try {
    return await Promise.race([call(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export interface PaymentProvider {
  readonly kind: "RAZORPAY";
  isConfigured(): boolean;
  /**
   * Which of the provider's accounts our keys belong to: test money or live money. Stored on every
   * payment, subscription and event, so one is never settled with the other. Null when unconfigured.
   */
  mode(): ProviderMode | null;
  createCheckout(input: CreateCheckoutInput): Promise<CreateCheckoutResult>;
  /** What the browser needs to open the checkout of an order that already exists at the provider. */
  checkoutPayload(
    input: Pick<CreateCheckoutInput, "amountMinor" | "currency" | "buyer"> & {
      providerOrderRef: string;
    },
  ): CreateCheckoutResult["clientPayload"];
  fetchOrder(providerOrderRef: string): Promise<ProviderOrder>;
  /** The captured payment on an order, if any — for reconciling an order whose webhook never landed. */
  findCapturedPayment(
    providerOrderRef: string,
  ): Promise<{ providerPaymentRef: string; method?: PaymentMethod } | null>;
  /** Idempotent on `refundId`. Throws ProviderRejectedError on a definite refusal. */
  refund(input: RefundInput): Promise<ProviderRefund>;
  /** Looks up a refund we may already have created for this payment (matched on `refundId`). */
  findRefund(input: {
    providerPaymentRef: string;
    refundId: string;
  }): Promise<ProviderRefund | null>;
  /** One refund of this payment by the provider's reference, or null when the payment has none like it. */
  fetchRefund(input: {
    providerPaymentRef: string;
    providerRefundRef: string;
  }): Promise<ProviderPaymentRefund | null>;
  /**
   * What the provider has refunded on a payment in all, by us or in its dashboard: every refund it lists that
   * did not fail, also one that is still pending.
   */
  fetchRefundedMinor(input: { providerPaymentRef: string }): Promise<bigint>;
  /** What the provider says about a dispute and its payment today, for staff to read before they decide. */
  fetchDisputeFacts(input: {
    providerDisputeRef: string;
    providerPaymentRef: string;
  }): Promise<ProviderDisputeFacts>;
  /**
   * Verifies a webhook body signature against the current secret or, during a
   * rotation, the previous one.
   */
  verifyWebhookSignature(rawBody: string, signature: string): boolean;
  /** Verifies the browser-returned payment signature (checkout callback). */
  verifyCheckoutSignature(params: {
    providerOrderRef: string;
    providerPaymentRef: string;
    signature: string;
  }): boolean;
}
