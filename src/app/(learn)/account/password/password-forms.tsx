"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { changePassword } from "@/actions/account";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth/client";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password-rules";

import { showActionError } from "../action-error";

export function ChangePasswordForm() {
  const [form, setForm] = useState<HTMLFormElement | null>(null);
  const change = useAction(changePassword, {
    onSuccess: () => {
      form?.reset();
      toast.success("Password changed. Your other devices are signed out.");
    },
    onError: showActionError,
  });
  return (
    <form
      ref={setForm}
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        change.execute({
          currentPassword: String(data.get("currentPassword")),
          newPassword: String(data.get("newPassword")),
        });
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="currentPassword">Current password</Label>
        <Input
          id="currentPassword"
          name="currentPassword"
          type="password"
          required
          autoComplete="current-password"
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="newPassword">New password</Label>
        <Input
          id="newPassword"
          name="newPassword"
          type="password"
          required
          minLength={MIN_PASSWORD_LENGTH}
          autoComplete="new-password"
        />
        <p className="text-xs text-muted-foreground">At least {MIN_PASSWORD_LENGTH} characters.</p>
      </div>
      <Button type="submit" className="rounded-full" disabled={change.isPending}>
        {change.isPending ? "Changing…" : "Change password"}
      </Button>
    </form>
  );
}

/** The ordinary reset link, sent to the account's own address. It also sets a first password. */
export function SetPasswordByEmail({ email }: { email: string }) {
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  if (state === "sent") {
    return <p className="text-sm">We emailed a link to {email}. It works for one hour.</p>;
  }
  return (
    <>
      <p className="text-sm text-muted-foreground">
        If you also want a password, we can email you a link to set one. Setting it signs you out
        everywhere.
      </p>
      <Button
        variant="outline"
        className="rounded-full"
        disabled={state === "sending"}
        onClick={async () => {
          setState("sending");
          const { error } = await authClient.requestPasswordReset({
            email,
            redirectTo: "/reset-password",
          });
          if (error) toast.error(error.message ?? "Could not send the email");
          setState(error ? "idle" : "sent");
        }}
      >
        Email me a link
      </Button>
    </>
  );
}
