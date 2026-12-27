/**
 * The email certainly did not go out: we have no key, or the provider said no. Any other failure, a timeout above all, leaves
 * open whether it arrived.
 */
export class EmailRefusedError extends Error {}

/**
 * Whether an answer of the provider is a no. 408 and 409 are none: 409 says that this key was used before. Without a number
 * there was no answer.
 */
export const isRefusal = (status: number | null | undefined) =>
  typeof status === "number" && status >= 400 && status < 500 && status !== 408 && status !== 409;
