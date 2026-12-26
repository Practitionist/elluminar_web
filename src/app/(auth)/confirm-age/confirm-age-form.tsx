"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { confirmAge } from "@/actions/consent";
import { AgeAndTermsFields } from "@/components/auth/age-and-terms-fields";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth/client";
import { ACCEPT_REQUIRED_MESSAGE, UNDER_AGE_ACCOUNT_MESSAGE } from "@/lib/consent/notices";

export function ConfirmAgeForm({ next }: { next: string }) {
  const [underAge, setUnderAge] = useState(false);
  const { execute, isPending } = useAction(confirmAge, {
    // A full load on purpose, so nothing cached from before the confirmation is shown.
    onSuccess: () => window.location.assign(next),
    onError: ({ error }) => toast.error(error.serverError ?? "Could not save your answer"),
  });

  async function signOut() {
    await authClient.signOut();
    // A full load on purpose, so nothing of the signed-in session stays on screen.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/");
  }

  return (
    <div className="space-y-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          if (form.get("isAdult") !== "yes") return setUnderAge(true);
          if (!form.get("acceptTerms")) return void toast.error(ACCEPT_REQUIRED_MESSAGE);
          execute({ isAdult: true, acceptTerms: true });
        }}
        className="space-y-4"
      >
        <AgeAndTermsFields onAnswer={(isAdult) => setUnderAge(!isAdult)} />
        {underAge ? (
          <p role="status" className="text-muted-foreground text-sm">
            {UNDER_AGE_ACCOUNT_MESSAGE}
          </p>
        ) : (
          <Button type="submit" className="w-full rounded-full" disabled={isPending}>
            {isPending ? "Saving…" : "Continue"}
          </Button>
        )}
      </form>
      <Button type="button" variant="ghost" className="w-full rounded-full" onClick={signOut}>
        Sign out
      </Button>
    </div>
  );
}
