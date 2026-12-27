import "server-only";

import * as Sentry from "@sentry/nextjs";

export const PAYMENTS_UNAVAILABLE =
  "We can't take payments at the moment. Nothing was charged. Please try again later, or contact us.";

/** The buyer reads the plain sentence; what is wrong with the setup goes to the log. */
export function paymentsOff(detail: string): string {
  console.error("[payments]", detail);
  Sentry.logger.error("payments are off", { detail });
  return PAYMENTS_UNAVAILABLE;
}
