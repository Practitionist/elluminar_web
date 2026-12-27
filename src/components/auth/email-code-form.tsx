"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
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
import { afterSignInPath, withNext } from "@/lib/auth/safe-redirect";

const CODE_MESSAGES: Record<string, string> = {
  INVALID_OTP: "That code isn't right. Use the newest email, or ask for a new code.",
  OTP_EXPIRED: "That code has expired. Ask for a new one.",
  TOO_MANY_ATTEMPTS: "Too many wrong tries. Ask for a new code.",
};

/**
 * Confirms a new email address with the code we mailed. The password typed a moment ago goes along
 * with it: the server accepts a code only from the person who chose the account's password.
 */
export function EmailCodeForm({
  email,
  password,
  answers,
  next,
}: {
  email: string;
  password: string;
  /** What was answered at sign-up. Without it the age page asks after this step. */
  answers?: { isAdult: true; acceptTerms: true };
  next: string;
}) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const otp = String(new FormData(e.currentTarget).get("code")).trim();
    setLoading(true);
    const body = { email, otp, password, ...answers };
    const { error } = await authClient.emailOtp.verifyEmail(body);
    setLoading(false);
    if (error) {
      toast.error(CODE_MESSAGES[error.code ?? ""] ?? error.message ?? "Could not check the code");
      return;
    }
    router.push(afterSignInPath(next));
    router.refresh();
  }

  async function onResend() {
    setLoading(true);
    const body = { email, password };
    const { error } = await authClient.sendVerificationEmail(body);
    setLoading(false);
    if (error) toast.error(error.message ?? "Could not send a new code");
    else toast.success("If this address is waiting to be confirmed, a new code is on its way.");
  }

  return (
    <Card className="rounded-3xl border border-border ring-0 [--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle className="font-display text-2xl font-medium tracking-tight">
          Confirm your email
        </CardTitle>
        <CardDescription>Type the 6-digit code we emailed to {email}.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="code">Code</Label>
            <Input
              id="code"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\s*[0-9]{6}\s*"
              title="The 6 digits from the email"
              required
              autoFocus
              className="text-center font-mono tracking-[0.3em]"
            />
          </div>
          <Button type="submit" className="w-full rounded-full" disabled={loading}>
            {loading ? "One moment…" : "Confirm"}
          </Button>
        </form>
        <Button
          type="button"
          variant="outline"
          className="w-full rounded-full"
          disabled={loading}
          onClick={onResend}
        >
          Send a new code
        </Button>
        <p className="text-center text-sm text-muted-foreground">
          No code after a few minutes? The address may already have an account.{" "}
          <Link
            href={withNext("/sign-in", next)}
            className="font-semibold text-primary hover:underline"
          >
            Sign in
          </Link>{" "}
          or{" "}
          <Link
            href={withNext("/forgot-password", next)}
            className="font-semibold text-primary hover:underline"
          >
            reset your password
          </Link>
          .
        </p>
      </CardContent>
    </Card>
  );
}
