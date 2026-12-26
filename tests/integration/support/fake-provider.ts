import crypto from "node:crypto";

import {
  ProviderRejectedError,
  type CreateCheckoutInput,
  type PaymentProvider,
  type ProviderDisputeFacts,
  type ProviderRefund,
  type RefundInput,
} from "@/lib/payments/provider";

/**
 * In-memory stand-in for Razorpay. The signature maths is real (HMAC-SHA256
 * with test secrets), so a test that forges or replays a signature fails for
 * the same reason it would in production.
 */
const KEY_SECRET = "test_key_secret";
const WEBHOOK_SECRET = "test_webhook_secret";
/** The secret being rotated out (`RAZORPAY_WEBHOOK_SECRET_PREVIOUS`). */
const PREVIOUS_WEBHOOK_SECRET = "test_webhook_secret_previous";

const hmac = (secret: string, payload: string) =>
  crypto.createHmac("sha256", secret).update(payload).digest("hex");

type FakeOrder = {
  id: string;
  amountMinor: bigint;
  currency: string;
  paidMinor: bigint;
  paymentRef: string | null;
};

type RefundBehaviour =
  | "accept"
  | "reject"
  | "timeout"
  /** 409: another request with this idempotency key is still in progress (unknown). */
  | "conflict-in-progress"
  /** 409: a different request with this key was already processed (a refusal). */
  | "conflict-processed";

class FakeProvider implements PaymentProvider {
  readonly kind = "RAZORPAY" as const;

  private orders = new Map<string, FakeOrder>();
  private refunds = new Map<
    string,
    ProviderRefund & { paymentRef: string; amountMinor: bigint }
  >();
  private seq = 0;

  /** How the next refund calls behave. */
  refundBehaviour: RefundBehaviour = "accept";
  /** Number of times the refund endpoint was actually hit. */
  refundCalls = 0;
  /** The next N refund lookups miss even when the refund exists (a lagging list). */
  refundLookupMisses = 0;

  reset() {
    this.orders.clear();
    this.refunds.clear();
    this.seq = 0;
    this.refundBehaviour = "accept";
    this.refundCalls = 0;
    this.refundLookupMisses = 0;
    this.disputeFacts = null;
    this.accountMode = "TEST";
  }

  /** Which provider account the application holds keys for; a test switches it to simulate the other. */
  accountMode: "TEST" | "LIVE" = "TEST";

  isConfigured() {
    return true;
  }

  mode() {
    return this.accountMode;
  }

  checkoutPayload(input: { providerOrderRef: string }) {
    return { razorpayOrderId: input.providerOrderRef };
  }

  async createCheckout(input: CreateCheckoutInput) {
    const id = `order_${++this.seq}`;
    this.orders.set(id, {
      id,
      amountMinor: input.amountMinor,
      currency: input.currency,
      paidMinor: 0n,
      paymentRef: null,
    });
    return { providerOrderRef: id, clientPayload: this.checkoutPayload({ providerOrderRef: id }) };
  }

  async fetchOrder(providerOrderRef: string) {
    const order = this.mustOrder(providerOrderRef);
    return {
      providerOrderRef,
      status: order.paymentRef ? ("paid" as const) : ("created" as const),
      amountMinor: order.amountMinor,
      amountPaidMinor: order.paidMinor,
      currency: order.currency,
    };
  }

  async findCapturedPayment(providerOrderRef: string) {
    const order = this.mustOrder(providerOrderRef);
    return order.paymentRef
      ? { providerPaymentRef: order.paymentRef, method: "UPI" as const }
      : null;
  }

  async refund(input: RefundInput): Promise<ProviderRefund> {
    this.refundCalls += 1;
    if (this.refundBehaviour === "timeout") throw new Error("ETIMEDOUT");
    if (this.refundBehaviour === "reject") {
      throw new ProviderRejectedError("The payment has been fully refunded already");
    }
    // What `postRefund` turns Razorpay's two 409s into (`refundFailureVerdict`).
    if (this.refundBehaviour === "conflict-in-progress") {
      throw new Error(
        "Razorpay refund request conflicted (409): Another request with the same idempotency key is still in progress.",
      );
    }
    if (this.refundBehaviour === "conflict-processed") {
      throw new ProviderRejectedError(
        "Different request with the same idempotency key has already been processed.",
        undefined,
        "idempotency-key-reused",
      );
    }
    // Idempotent on our refund id, like X-Refund-Idempotency.
    const existing = this.refunds.get(input.refundId);
    if (existing) return existing;
    const refund = {
      providerRefundRef: `rfnd_${++this.seq}`,
      status: "pending" as const,
      raw: { notes: { refundId: input.refundId } },
      paymentRef: input.providerPaymentRef,
      amountMinor: input.amountMinor,
    };
    this.refunds.set(input.refundId, refund);
    return refund;
  }

  async findRefund({ refundId }: { providerPaymentRef: string; refundId: string }) {
    if (this.refundLookupMisses > 0) {
      this.refundLookupMisses -= 1;
      return null;
    }
    return this.refunds.get(refundId) ?? null;
  }

  /** A refund someone made in the provider's dashboard. */
  refundInDashboard(
    providerPaymentRef: string,
    amountMinor: bigint,
    status: ProviderRefund["status"] = "processed",
  ) {
    const providerRefundRef = `rfnd_dash${++this.seq}`;
    this.refunds.set(providerRefundRef, {
      providerRefundRef,
      status,
      raw: {},
      paymentRef: providerPaymentRef,
      amountMinor,
    });
    return providerRefundRef;
  }

  async fetchRefund(input: { providerPaymentRef: string; providerRefundRef: string }) {
    for (const [key, r] of this.refunds) {
      if (
        r.providerRefundRef === input.providerRefundRef &&
        r.paymentRef === input.providerPaymentRef
      ) {
        return {
          providerRefundRef: r.providerRefundRef,
          refundId: key === r.providerRefundRef ? null : key,
          status: r.status,
          amountMinor: r.amountMinor,
          currency: "INR",
        };
      }
    }
    return null;
  }

  async fetchRefundedMinor({ providerPaymentRef }: { providerPaymentRef: string }) {
    return [...this.refunds.values()]
      .filter((r) => r.paymentRef === providerPaymentRef && r.status !== "failed")
      .reduce((sum, r) => sum + r.amountMinor, 0n);
  }

  /** What the provider says about any dispute; null makes the call fail. */
  disputeFacts: ProviderDisputeFacts | null = null;

  async fetchDisputeFacts() {
    if (!this.disputeFacts) throw new Error("ETIMEDOUT");
    return this.disputeFacts;
  }

  verifyWebhookSignature(rawBody: string, signature: string) {
    // Current or previous secret, as the real adapter accepts during a rotation.
    return [WEBHOOK_SECRET, PREVIOUS_WEBHOOK_SECRET].some(
      (secret) => hmac(secret, rawBody) === signature,
    );
  }

  verifyCheckoutSignature(params: {
    providerOrderRef: string;
    providerPaymentRef: string;
    signature: string;
  }) {
    return (
      hmac(KEY_SECRET, `${params.providerOrderRef}|${params.providerPaymentRef}`) ===
      params.signature
    );
  }

  // ── test controls ────────────────────────────────────────────────

  /**
   * The buyer pays the order. Returns what Razorpay's checkout hands the
   * browser. `amountMinor` overrides what the provider reports as paid.
   */
  pay(providerOrderRef: string, opts: { amountMinor?: bigint } = {}) {
    const order = this.mustOrder(providerOrderRef);
    order.paymentRef = `pay_${++this.seq}`;
    order.paidMinor = opts.amountMinor ?? order.amountMinor;
    return {
      providerOrderRef,
      providerPaymentRef: order.paymentRef,
      signature: hmac(KEY_SECRET, `${providerOrderRef}|${order.paymentRef}`),
    };
  }

  /**
   * A signed webhook request body for an event. `secret` picks the signing
   * key: the current one, the one being rotated out, or one we do not hold.
   * A string body is sent as given (for bodies that are not JSON).
   */
  signWebhook(body: unknown, secret: "current" | "previous" | "unknown" = "current") {
    const rawBody = typeof body === "string" ? body : JSON.stringify(body);
    // What an event says about a refund is so at the provider too.
    if (rawBody.includes('"refund.failed"')) {
      for (const refund of this.refunds.values()) {
        if (rawBody.includes(`"${refund.providerRefundRef}"`)) refund.status = "failed";
      }
    }
    const key =
      secret === "current"
        ? WEBHOOK_SECRET
        : secret === "previous"
          ? PREVIOUS_WEBHOOK_SECRET
          : "not_a_secret_we_hold";
    return { rawBody, signature: hmac(key, rawBody) };
  }

  /** The `order.paid` event Razorpay would send for a paid order. */
  orderPaidEvent(providerOrderRef: string) {
    const order = this.mustOrder(providerOrderRef);
    if (!order.paymentRef) throw new Error("order not paid");
    return {
      event: "order.paid",
      payload: {
        order: {
          entity: {
            id: order.id,
            amount_paid: Number(order.paidMinor),
            currency: order.currency,
          },
        },
        payment: {
          entity: {
            id: order.paymentRef,
            order_id: order.id,
            amount: Number(order.paidMinor),
            currency: order.currency,
            method: "upi",
          },
        },
      },
    };
  }

  private mustOrder(ref: string) {
    const order = this.orders.get(ref);
    if (!order) throw new Error(`fake provider: unknown order ${ref}`);
    return order;
  }
}

export const fakeProvider = new FakeProvider();
