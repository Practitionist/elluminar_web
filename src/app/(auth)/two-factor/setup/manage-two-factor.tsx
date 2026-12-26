"use client";

import Link from "next/link";
import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { replaceBackupCodes, turnOffTwoFactor } from "@/actions/two-factor";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { BackupCodes } from "./backup-codes";
import { signInAgain } from "./set-up-two-factor";

export function ManageTwoFactor({ home }: { home: string }) {
  const [codes, setCodes] = useState<string[] | null>(null);
  const onError = ({ error }: { error: { serverError?: string } }) =>
    void toast.error(error.serverError ?? "That did not work. Try again.");
  const replace = useAction(replaceBackupCodes, {
    onSuccess: ({ data }) => setCodes(data.backupCodes),
    onError,
  });
  const turnOff = useAction(turnOffTwoFactor, { onSuccess: signInAgain, onError });
  const busy = replace.isPending || turnOff.isPending;

  if (codes) return <BackupCodes codes={codes} home={home} />;

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const code = String(new FormData(e.currentTarget).get("code")).trim();
        // Authenticator codes are digits only; backup codes are longer and have a dash.
        const input = { code, isBackupCode: !/^\d{6}$/.test(code) };
        const pressed = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
        if (pressed === "off") turnOff.execute(input);
        else replace.execute(input);
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="code">A code from your app, or a backup code</Label>
        <Input
          id="code"
          name="code"
          autoComplete="one-time-code"
          required
          className="text-center font-mono tracking-[0.2em]"
        />
      </div>
      <Button type="submit" value="codes" className="w-full rounded-full" disabled={busy}>
        Get new backup codes
      </Button>
      <Button
        type="submit"
        value="off"
        variant="destructive"
        className="w-full rounded-full"
        disabled={busy}
      >
        Turn off, or move to a new phone
      </Button>
      <p className="text-muted-foreground text-xs">
        New backup codes replace the old ones. Turning it off signs you out everywhere, and staff
        pages stay closed until you set it up again.
      </p>
      <Link href={home} className="hover:text-primary block text-center text-sm">
        Back
      </Link>
    </form>
  );
}
