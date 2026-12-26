import { safeNextPath } from "@/lib/auth/safe-redirect";

/** The one-time page where a signed-in person without a confirmation gives it. */
export const CONFIRM_AGE_PATH = "/confirm-age";

/** Request header the proxy sets to the protected path being asked for, so the gate can return there. */
export const NEXT_PATH_HEADER = "x-next-path";

export function hasConfirmedAdulthood(user: object): boolean {
  return Boolean((user as { adultConfirmedAt?: Date | null }).adultConfirmedAt);
}

/** Where to go after the gate. Never back to the gate or to a sign-in page, so it cannot loop. */
export function gateNextPath(value: string | null | undefined): string {
  const next = safeNextPath(value);
  const path = new URL(next, "https://same-origin.invalid").pathname;
  const loops = [CONFIRM_AGE_PATH, "/sign-in", "/sign-up"].some(
    (p) => path === p || path.startsWith(`${p}/`),
  );
  return loops ? "/learn" : next;
}

export function confirmAgeHref(next: string | null | undefined): string {
  return `${CONFIRM_AGE_PATH}?next=${encodeURIComponent(gateNextPath(next))}`;
}
