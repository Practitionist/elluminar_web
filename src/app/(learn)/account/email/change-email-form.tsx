"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { confirmEmailChange, requestEmailChange } from "@/actions/account";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { showActionError } from "../action-error";

export function ChangeEmailForm({ needsPassword }: { needsPassword: boolean }) {
  const router = useRouter();
  const [newEmail, setNewEmail] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const request = useAction(requestEmailChange, {
    onSuccess: () => setCodeSent(true),
    onError: showActionError,
  });
  const confirm = useAction(confirmEmailChange, {
    onSuccess: () => {
      toast.success("Your email address is changed.");
      setCodeSent(false);
      setNewEmail("");
      router.refresh();
    },
    onError: showActionError,
  });

  if (codeSent) {
    return (
      <form
        key="code"
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          const code = String(new FormData(e.currentTarget).get("code"));
          confirm.execute({ newEmail, code });
        }}
      >
        <p className="text-sm">
          If {newEmail} can be used, we have emailed it a 6-digit code. Your address changes only
          when you type it here.
        </p>
        <div className="space-y-2">
          <Label htmlFor="code">Code</Label>
          <Input
            id="code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            className="text-center font-mono tracking-[0.3em]"
          />
        </div>
        <div className="flex gap-2">
          <Button type="submit" className="rounded-full" disabled={confirm.isPending}>
            {confirm.isPending ? "Checking…" : "Change my email"}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="rounded-full"
            onClick={() => setCodeSent(false)}
          >
            Start again
          </Button>
        </div>
      </form>
    );
  }

  return (
    <form
      key="address"
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const password = String(new FormData(e.currentTarget).get("password") ?? "");
        request.execute({ newEmail, password: password || undefined });
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="newEmail">New email address</Label>
        <Input
          id="newEmail"
          type="email"
          required
          autoComplete="email"
          value={newEmail}
          onChange={(e) => setNewEmail(e.target.value)}
        />
      </div>
      {needsPassword && (
        <div className="space-y-2">
          <Label htmlFor="password">Your password</Label>
          <Input
            id="password"
            name="password"
            type="password"
            required
            autoComplete="current-password"
          />
        </div>
      )}
      <Button type="submit" className="rounded-full" disabled={request.isPending}>
        {request.isPending ? "Sending…" : "Send a code"}
      </Button>
    </form>
  );
}
