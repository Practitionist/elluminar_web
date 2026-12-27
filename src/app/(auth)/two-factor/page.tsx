"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth/client";
import { afterSignInPath } from "@/lib/auth/safe-redirect";

function TwoFactorForm() {
  const router = useRouter();
  const next = afterSignInPath(useSearchParams().get("next"));
  const [loading, setLoading] = useState(false);
  const [useBackup, setUseBackup] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code")).trim();
    setLoading(true);
    const { error } = useBackup
      ? await authClient.twoFactor.verifyBackupCode({ code })
      : await authClient.twoFactor.verifyTotp({ code });
    setLoading(false);
    if (error) {
      toast.error(error.message ?? "Invalid code");
      return;
    }
    router.push(next);
    router.refresh();
  }

  return (
    <Card className="rounded-3xl border border-border ring-0 [--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle className="font-display text-2xl font-medium tracking-tight">
          Two-factor authentication
        </CardTitle>
        <CardDescription>
          {useBackup
            ? "Enter one of your backup codes."
            : "Enter the 6-digit code from your authenticator app."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="code">{useBackup ? "Backup code" : "Code"}</Label>
            <Input
              key={useBackup ? "backup" : "totp"}
              id="code"
              name="code"
              inputMode={useBackup ? "text" : "numeric"}
              autoComplete="one-time-code"
              required
              className="text-center font-mono tracking-[0.3em]"
            />
          </div>
          <Button type="submit" className="w-full rounded-full" disabled={loading}>
            {loading ? "Verifying…" : "Verify"}
          </Button>
        </form>
        <button
          type="button"
          className="w-full text-center text-sm text-muted-foreground hover:text-primary"
          onClick={() => setUseBackup((v) => !v)}
        >
          {useBackup ? "Use authenticator code instead" : "Use a backup code instead"}
        </button>
        {useBackup && (
          <p className="text-center text-xs text-muted-foreground">
            Each backup code works once. If you have lost these too, ask the platform owner to reset
            two-factor for you.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export default function TwoFactorPage() {
  return (
    <Suspense>
      <TwoFactorForm />
    </Suspense>
  );
}
