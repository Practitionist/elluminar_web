"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { confirmAge, deleteUnconfirmedAccount } from "@/actions/consent";
import { AgeAndTermsFields } from "@/components/auth/age-and-terms-fields";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth/client";
import {
  ACCEPT_REQUIRED_MESSAGE,
  ACCOUNT_KEPT_MESSAGE,
  ACCOUNT_REMOVED_MESSAGE,
  UNDER_AGE_ACCOUNT_MESSAGE,
} from "@/lib/consent/notices";

export function ConfirmAgeForm({ next }: { next: string }) {
  const [underAge, setUnderAge] = useState(false);
  const { execute, isPending } = useAction(confirmAge, {
    // A full load on purpose, so nothing cached from before the confirmation is shown.
    onSuccess: () => window.location.assign(next),
    onError: ({ error }) => toast.error(error.serverError ?? "Could not save your answer"),
  });

  const [goodbye, setGoodbye] = useState<string | null>(null);
  const removal = useAction(deleteUnconfirmedAccount, {
    onSuccess: async ({ data }) => {
      // Clears the cookie; a deleted account's session is already gone.
      await authClient.signOut();
      setGoodbye(data?.removed ? ACCOUNT_REMOVED_MESSAGE : ACCOUNT_KEPT_MESSAGE);
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Could not delete the account"),
  });

  async function signOut() {
    await authClient.signOut();
    // A full load on purpose, so nothing of the signed-in session stays on screen.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/");
  }

  if (goodbye) {
    return (
      <p role="status" className="text-muted-foreground text-sm">
        {goodbye}
      </p>
    );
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
          <div className="space-y-3">
            <p role="status" className="text-muted-foreground text-sm">
              {UNDER_AGE_ACCOUNT_MESSAGE}
            </p>
            <Button
              type="button"
              variant="destructive"
              className="w-full rounded-full"
              disabled={removal.isPending}
              onClick={() => removal.execute({ confirm: true })}
            >
              {removal.isPending ? "Deleting…" : "Delete my account and sign out"}
            </Button>
          </div>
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
