"use client";

import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth/client";

import { BackupCodes } from "./backup-codes";

/** Ends the session and comes back to this page through the sign-in page. */
export async function signInAgain() {
  await authClient.signOut();
  // A full load on purpose, so nothing of the old session stays on screen.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign(`/sign-in?next=${encodeURIComponent("/two-factor/setup")}`);
}

export function SignInAgain() {
  return (
    <div className="space-y-4">
      <p className="text-muted-foreground text-sm">
        You signed in a while ago. To be sure it is you, sign in again and then set this up.
      </p>
      <Button type="button" className="w-full rounded-full" onClick={signInAgain}>
        Sign in again
      </Button>
    </div>
  );
}

export function SetUpTwoFactor({ hasPassword, home }: { hasPassword: boolean; home: string }) {
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState<{ totpURI: string; backupCodes: string[] } | null>(null);
  const [confirmed, setConfirmed] = useState(false);

  async function start(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const password = new FormData(e.currentTarget).get("password");
    setBusy(true);
    const { data, error } = await authClient.twoFactor.enable({
      ...(typeof password === "string" ? { password } : {}),
      method: "totp",
    });
    setBusy(false);
    if (error || data.method !== "totp") {
      toast.error(error?.message ?? "Could not start. Try again.");
      return;
    }
    setSetup(data);
  }

  async function confirm(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code")).trim();
    setBusy(true);
    const { error } = await authClient.twoFactor.verifyTotp({ code });
    setBusy(false);
    if (error) {
      toast.error(error.message ?? "That code is not right");
      return;
    }
    setConfirmed(true);
  }

  if (setup && confirmed) return <BackupCodes codes={setup.backupCodes} home={home} />;

  if (setup) {
    const key = new URL(setup.totpURI).searchParams.get("secret") ?? "";
    return (
      <form onSubmit={confirm} className="space-y-4">
        <p className="text-sm">
          Scan this with an authenticator app, such as Google Authenticator or 1Password.
        </p>
        {/* Drawn in the browser: the secret inside goes to no other service. */}
        <div className="mx-auto w-fit rounded-2xl bg-white p-4">
          <QRCodeSVG value={setup.totpURI} size={176} title="QR code for your authenticator app" />
        </div>
        <div className="space-y-1 text-sm">
          <p className="text-muted-foreground">Cannot scan it? Type this key into the app:</p>
          <p className="font-mono break-all select-all">{key.match(/.{1,4}/g)?.join(" ")}</p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="code">The 6-digit code the app shows</Label>
          <Input
            id="code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            className="text-center font-mono tracking-[0.3em]"
          />
        </div>
        <Button type="submit" className="w-full rounded-full" disabled={busy}>
          {busy ? "Checking…" : "Turn on two-factor"}
        </Button>
      </form>
    );
  }

  return (
    <form onSubmit={start} className="space-y-4">
      {hasPassword && (
        <div className="space-y-2">
          <Label htmlFor="password">Your password</Label>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
        </div>
      )}
      <Button type="submit" className="w-full rounded-full" disabled={busy}>
        {busy ? "Starting…" : "Set up two-factor"}
      </Button>
    </form>
  );
}
