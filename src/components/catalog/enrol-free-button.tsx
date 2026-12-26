"use client";

import { usePathname, useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { createCheckout } from "@/actions/checkout";
import { Button } from "@/components/ui/button";
import { useSession } from "@/lib/auth/client";
import { confirmAgeHref, hasConfirmedAdulthood } from "@/lib/consent/gate";

/**
 * Joins a free course or a free cohort in one click, without going to the cart. The server decides whether it
 * is free; signing in and the 18+ confirmation come first, and both bring the visitor back here.
 */
export function EnrolFreeButton({
  item,
  size = "lg",
}: {
  item: { courseId: string } | { cohortId: string };
  size?: "sm" | "lg";
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { data: session, isPending: loadingSession } = useSession();
  const { execute, isPending, hasSucceeded } = useAction(createCheckout, {
    onSuccess: () => {
      toast.success("You're enrolled. Your course is on your dashboard.");
      router.push("/learn");
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Could not enrol you. Try again."),
  });

  function enrol() {
    if (!session) router.push(`/sign-in?next=${encodeURIComponent(pathname)}`);
    else if (!hasConfirmedAdulthood(session.user)) router.push(confirmAgeHref(pathname));
    else execute({ freeItem: item });
  }

  return (
    <Button onClick={enrol} disabled={loadingSession || isPending || hasSucceeded} size={size}>
      {isPending || hasSucceeded ? "Enrolling…" : "Enrol for free"}
    </Button>
  );
}
