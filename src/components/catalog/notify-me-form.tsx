"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { useId } from "react";
import { toast } from "sonner";

import { notifyMe, stopNotifyMe } from "@/actions/interests";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function NotifyMeForm({
  item,
  what,
  signedIn,
  waiting,
}: {
  item: { productId: string; cohortId: string | null };
  /** Ends the sentence "one email when …". */
  what: string;
  signedIn: boolean;
  waiting: boolean;
}) {
  const router = useRouter();
  const id = useId();
  const onError = ({ error }: { error: { serverError?: string } }) =>
    toast.error(error.serverError ?? "That did not work. Check the address and try again.");
  const ask = useAction(notifyMe, { onSuccess: () => router.refresh(), onError });
  const stop = useAction(stopNotifyMe, { onSuccess: () => router.refresh(), onError });

  if (waiting) {
    return (
      <div className="space-y-2 text-sm">
        <p>You get one email when {what}. Then we delete your entry.</p>
        <Button variant="outline" size="sm" disabled={stop.isPending} onClick={() => stop.execute(item)}>
          Take it back
        </Button>
      </div>
    );
  }
  if (ask.result.data?.state === "asked") {
    return (
      <p role="status" className="text-sm">
        Thank you. If this is a new request, we send an email to this address: open the link in it and say yes. Without that
        we don&apos;t write again. We ask an address once a day at most, so it can take until tomorrow.
      </p>
    );
  }
  if (signedIn) {
    return (
      <div className="space-y-2">
        <Button variant="outline" size="sm" disabled={ask.isPending} onClick={() => ask.execute(item)}>
          {ask.isPending ? "One moment…" : "Notify me"}
        </Button>
        <p className="text-xs text-muted-foreground">
          One email when {what}, then we delete your entry. It is not a newsletter.
        </p>
      </div>
    );
  }
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        ask.execute({
          ...item,
          email: String(form.get("email") ?? ""),
          leaveEmpty: String(form.get("leaveEmpty") ?? ""),
        });
      }}
    >
      <Label htmlFor={id}>Your email address</Label>
      <Input id={id} name="email" type="email" required maxLength={200} autoComplete="email" />
      <div aria-hidden className="absolute -left-[9999px]">
        <label>
          Leave this empty
          <input name="leaveEmpty" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      <Button type="submit" variant="outline" size="sm" disabled={ask.isPending}>
        {ask.isPending ? "One moment…" : "Notify me"}
      </Button>
      <p className="text-xs text-muted-foreground">
        First we ask by email whether you want this. Then you get one email when {what}, and we delete your address. It is not a
        newsletter.
      </p>
    </form>
  );
}
