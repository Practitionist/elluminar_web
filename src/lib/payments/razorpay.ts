import "server-only";

import crypto from "node:crypto";

import Razorpay from "razorpay";

import { env } from "@/env";
import { constantTimeEqual } from "@/lib/http-guards";
import {
  ProviderRejectedError,
  toPaymentMethod,
  withProviderTimeout,
  type CreateCheckoutInput,
  type CreateCheckoutResult,
  type PaymentProvider,
  type ProviderRefund,
  type RefundInput,
} from "@/lib/payments/provider";

let client: Razorpay | null = null;
function razorpay(): Razorpay {
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
    throw new Error("Razorpay is not configured (set RAZORPAY_KEY_ID/RAZORPAY_KEY_SECRET).");
  }
  client ??= new Razorpay({
    key_id: env.RAZORPAY_KEY_ID,
    key_secret: env.RAZORPAY_KEY_SECRET,
  });
  return client;
}

function hmacSha256(secret: string, payload: string) {
  return crypto.createHmac("sha256", secret).update(payload).digest("hex");
}

/**
 * The SDK sets no timeout on its HTTP client, so a hung Razorpay call would
 * hold the request until the platform kills the function. Every SDK call is
 * bounded instead; a timeout surfaces as ProviderTimeoutError ("outcome
 * unknown"), and every caller already leaves state for the webhook or the
 * sweeper to settle.
 */
const SDK_TIMEOUT_MS = 8_000;
const bounded = <T>(operation: string, call: () => Promise<T>) =>
  withProviderTimeout(operation, call, SDK_TIMEOUT_MS);

type RazorpayRefundEntity = {
  id: string;
  status: "pending" | "processed" | "failed";
  notes?: Record<string, unknown> | unknown[];
  amount?: number;
  currency?: string;
};

function toProviderRefund(entity: RazorpayRefundEntity): ProviderRefund {
  return { providerRefundRef: entity.id, status: entity.status, raw: entity };
}

/** Every refund of a payment. A payment cannot have near a hundred. */
async function listRefunds(providerPaymentRef: string): Promise<RazorpayRefundEntity[]> {
  const { items } = await bounded("payments.fetchMultipleRefund", () =>
    razorpay().payments.fetchMultipleRefund(providerPaymentRef, { count: 100 }),
  );
  return items as RazorpayRefundEntity[];
}

const refundIdOf = ({ notes }: RazorpayRefundEntity) =>
  !Array.isArray(notes) && typeof notes?.refundId === "string" ? notes.refundId : null;

/**
 * Refunds go over plain HTTPS rather than the SDK: Razorpay's idempotency
 * header (`X-Refund-Idempotency`) is how a retry is prevented from refunding
 * twice, and the SDK drops every header outside its own allowlist.
 */
async function postRefund(input: RefundInput): Promise<RazorpayRefundEntity> {
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
    throw new Error("Razorpay is not configured (set RAZORPAY_KEY_ID/RAZORPAY_KEY_SECRET).");
  }
  const auth = Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString("base64");
  const response = await fetch(
    `https://api.razorpay.com/v1/payments/${encodeURIComponent(input.providerPaymentRef)}/refund`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/json",
        // ≥10 chars, [A-Za-z0-9_-] only — a UUID qualifies.
        "X-Refund-Idempotency": `refund_${input.refundId}`,
      },
      body: JSON.stringify({
        amount: Number(input.amountMinor),
        speed: "normal",
        notes: { ...input.notes, refundId: input.refundId },
      }),
      signal: AbortSignal.timeout(20_000),
    },
  );
  const body: unknown = await response.json().catch(() => null);
  if (response.ok) return body as RazorpayRefundEntity;
  const verdict = refundFailureVerdict(response.status, body);
  if (verdict.kind === "rejected") {
    throw new ProviderRejectedError(verdict.message, body, verdict.reason);
  }
  throw new Error(verdict.message);
}

/**
 * What a failed refund response means. Pure, so it is unit-tested.
 *
 * Razorpay answers 409 in two cases that need opposite handling
 * (docs: "Idempotent normal refunds"):
 *  - "Another request with the same idempotency key is still in progress" —
 *    our own earlier request is running; the outcome is unknown, retry later.
 *  - "Different request with the same idempotency key has already been
 *    processed" — the key was used with a different body. Retrying the same
 *    key can never succeed, so this is a refusal; the caller first looks the
 *    refund up once more in case the earlier request created it.
 * Any other 409, a 429 or a 5xx stays "unknown": treating it as a refusal
 * could mark a refund FAILED that Razorpay is about to pay out.
 */
export function refundFailureVerdict(
  status: number,
  body: unknown,
):
  | { kind: "rejected"; message: string; reason?: "idempotency-key-reused" }
  | { kind: "unknown"; message: string } {
  const description = (body as { error?: { description?: unknown } } | null)?.error?.description;
  const text = typeof description === "string" ? description : "";
  if (status === 409) {
    return /already been processed/i.test(text)
      ? { kind: "rejected", message: text, reason: "idempotency-key-reused" }
      : { kind: "unknown", message: `Razorpay refund request conflicted (${status}): ${text}` };
  }
  if (status >= 400 && status < 500 && status !== 429) {
    return { kind: "rejected", message: text || `Razorpay refused the refund (${status}).` };
  }
  return { kind: "unknown", message: `Razorpay refund request failed (${status}).` };
}

export const razorpayProvider: PaymentProvider = {
  kind: "RAZORPAY",

  isConfigured() {
    return Boolean(env.RAZORPAY_KEY_SECRET && razorpayMode(env.RAZORPAY_KEY_ID));
  },

  mode() {
    return razorpayMode(env.RAZORPAY_KEY_ID);
  },

  async createCheckout(input: CreateCheckoutInput): Promise<CreateCheckoutResult> {
    const order = await bounded("orders.create", () =>
      razorpay().orders.create({
        amount: Number(input.amountMinor), // Razorpay wants paise as number
        currency: input.currency,
        receipt: input.orderId,
        notes: input.notes,
      }),
    );
    return {
      providerOrderRef: order.id,
      clientPayload: razorpayProvider.checkoutPayload({ ...input, providerOrderRef: order.id }),
    };
  },

  checkoutPayload(input) {
    return {
      provider: "RAZORPAY",
      keyId: env.NEXT_PUBLIC_RAZORPAY_KEY_ID ?? env.RAZORPAY_KEY_ID,
      razorpayOrderId: input.providerOrderRef,
      amount: Number(input.amountMinor),
      currency: input.currency,
      prefill: {
        email: input.buyer.email,
        name: input.buyer.name ?? undefined,
        contact: input.buyer.phone ?? undefined,
      },
    };
  },

  async fetchOrder(providerOrderRef) {
    const order = await bounded("orders.fetch", () => razorpay().orders.fetch(providerOrderRef));
    return {
      providerOrderRef: order.id,
      status: order.status,
      amountMinor: BigInt(order.amount),
      amountPaidMinor: BigInt(order.amount_paid),
      currency: order.currency,
    };
  },

  async findCapturedPayment(providerOrderRef) {
    const { items } = await bounded("orders.fetchPayments", () =>
      razorpay().orders.fetchPayments(providerOrderRef),
    );
    const captured = items.find((p) => p.status === "captured");
    return captured
      ? { providerPaymentRef: captured.id, method: toPaymentMethod(captured.method) }
      : null;
  },

  async refund(input: RefundInput) {
    return toProviderRefund(await postRefund(input));
  },

  async findRefund({ providerPaymentRef, refundId }) {
    const match = (await listRefunds(providerPaymentRef)).find((r) => refundIdOf(r) === refundId);
    return match ? toProviderRefund(match) : null;
  },

  async fetchRefundedMinor({ providerPaymentRef }) {
    // Not the payment's `amount_refunded`: whether that falls again after a failed refund is not documented.
    return (await listRefunds(providerPaymentRef))
      .filter((r) => r.status !== "failed")
      .reduce((sum, r) => sum + BigInt(r.amount ?? 0), 0n);
  },

  async fetchRefund({ providerPaymentRef, providerRefundRef }) {
    const found = (await listRefunds(providerPaymentRef)).find((r) => r.id === providerRefundRef);
    if (!found) return null;
    return {
      providerRefundRef: found.id,
      refundId: refundIdOf(found),
      status: found.status,
      amountMinor: BigInt(found.amount ?? 0),
      currency: found.currency ?? "",
    };
  },

  async fetchDisputeFacts({ providerDisputeRef, providerPaymentRef }) {
    const [dispute, payment] = await Promise.all([
      bounded("disputes.fetch", () => razorpay().disputes.fetch(providerDisputeRef)),
      bounded("payments.fetch", () => razorpay().payments.fetch(providerPaymentRef)),
    ]);
    return {
      status: dispute.status,
      deductedMinor: BigInt(dispute.amount_deducted ?? 0),
      refundedMinor: BigInt(payment.amount_refunded ?? 0),
    };
  },

  verifyWebhookSignature(rawBody, signature) {
    // During a rotation Razorpay may still sign with the old secret for a
    // while; refusing those would fail deliveries, and Razorpay disables a
    // webhook that keeps failing for 24 hours.
    const secrets = [env.RAZORPAY_WEBHOOK_SECRET, env.RAZORPAY_WEBHOOK_SECRET_PREVIOUS].filter(
      (secret): secret is string => Boolean(secret),
    );
    return secrets.some((secret) => constantTimeEqual(hmacSha256(secret, rawBody), signature));
  },

  verifyCheckoutSignature({ providerOrderRef, providerPaymentRef, signature }) {
    if (!env.RAZORPAY_KEY_SECRET) return false;
    const expected = hmacSha256(
      env.RAZORPAY_KEY_SECRET,
      `${providerOrderRef}|${providerPaymentRef}`,
    );
    return constantTimeEqual(expected, signature);
  },
};

// ── Razorpay Subscriptions (recurring mandates) ─────────────────────
// Provider-specific by nature; Dodo's equivalent slots in behind the same
// call sites when issue old#1 lands.

/**
 * Test and live mode have separate ids for everything, and every environment shares one
 * database, so each stored provider reference carries its mode.
 * The mode comes from the key id's documented prefix; the key is never logged.
 */
export function razorpayMode(keyId: string | undefined): "TEST" | "LIVE" | null {
  if (keyId?.startsWith("rzp_test_")) return "TEST";
  if (keyId?.startsWith("rzp_live_")) return "LIVE";
  return null;
}

export async function ensureRazorpayPlan(input: {
  name: string;
  amountMinor: bigint;
  currency: string;
  interval: "MONTHLY" | "ANNUAL";
}): Promise<string> {
  const plan = await bounded("plans.create", () =>
    razorpay().plans.create({
      period: input.interval === "MONTHLY" ? "monthly" : "yearly",
      interval: 1,
      item: {
        name: input.name,
        amount: Number(input.amountMinor),
        currency: input.currency,
      },
    }),
  );
  return plan.id;
}

/** What a stored plan charges at Razorpay. A plan there never changes, so this is what a subscriber pays. */
export async function fetchRazorpayPlanAmount(
  razorpayPlanId: string,
): Promise<{ amountMinor: bigint; currency: string }> {
  const { item } = await bounded("plans.fetch", () => razorpay().plans.fetch(razorpayPlanId));
  return { amountMinor: BigInt(item.amount), currency: item.currency };
}

export async function createRazorpaySubscription(input: {
  razorpayPlanId: string;
  interval: "MONTHLY" | "ANNUAL";
  notes?: Record<string, string>;
}): Promise<{ providerSubRef: string; clientPayload: Record<string, unknown> }> {
  const subscription = await bounded("subscriptions.create", () =>
    razorpay().subscriptions.create({
      plan_id: input.razorpayPlanId,
      total_count: input.interval === "MONTHLY" ? 120 : 10, // 10 years of cycles
      customer_notify: 1,
      notes: input.notes,
    }),
  );
  return {
    providerSubRef: subscription.id,
    clientPayload: {
      provider: "RAZORPAY",
      keyId: env.NEXT_PUBLIC_RAZORPAY_KEY_ID ?? env.RAZORPAY_KEY_ID,
      razorpaySubscriptionId: subscription.id,
    },
  };
}

/** Razorpay's own view of a subscription — status and the paid-for period. */
export async function fetchRazorpaySubscription(providerSubRef: string): Promise<{
  status: string;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
}> {
  const sub = await bounded("subscriptions.fetch", () =>
    razorpay().subscriptions.fetch(providerSubRef),
  );
  return {
    status: sub.status,
    currentPeriodStart: sub.current_start ? new Date(sub.current_start * 1000) : null,
    currentPeriodEnd: sub.current_end ? new Date(sub.current_end * 1000) : null,
  };
}

export async function cancelRazorpaySubscription(
  providerSubRef: string,
  cancelAtCycleEnd: boolean,
) {
  await bounded("subscriptions.cancel", () =>
    razorpay().subscriptions.cancel(providerSubRef, cancelAtCycleEnd),
  );
}

export function verifyRazorpaySubscriptionSignature(params: {
  providerPaymentRef: string;
  providerSubRef: string;
  signature: string;
}): boolean {
  if (!env.RAZORPAY_KEY_SECRET) return false;
  const expected = hmacSha256(
    env.RAZORPAY_KEY_SECRET,
    `${params.providerPaymentRef}|${params.providerSubRef}`,
  );
  return constantTimeEqual(expected, params.signature);
}
