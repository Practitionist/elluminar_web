"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { toast } from "sonner";

import { EmailCodeForm } from "@/components/auth/email-code-form";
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
import { Separator } from "@/components/ui/separator";
import { authClient } from "@/lib/auth/client";
import { afterSignInPath, safeNextPath, withNext } from "@/lib/auth/safe-redirect";

function Form({ google }: { google: boolean }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = safeNextPath(searchParams.get("next"));
  const goOn = afterSignInPath(next);
  const [loading, setLoading] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState<{ email: string; password: string } | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setLoading(true);
    const account = { email: String(form.get("email")), password: String(form.get("password")) };
    const { data, error } = await authClient.signIn.email({ ...account, callbackURL: goOn });
    setLoading(false);
    if (error) {
      if (error.code === "EMAIL_NOT_VERIFIED") {
        setUnconfirmed(account);
      } else {
        toast.error(error.message ?? "Sign in failed");
      }
      return;
    }
    // Not signed in yet: the auth client is already opening the code page.
    if (data && "twoFactorRedirect" in data) return;
    router.push(goOn);
    router.refresh();
  }

  async function onGoogle() {
    const { error } = await authClient.signIn.social({
      provider: "google",
      callbackURL: goOn,
    });
    if (error) toast.error(error.message ?? "Google sign-in isn't available right now");
  }

  if (unconfirmed) return <EmailCodeForm {...unconfirmed} next={next} />;

  return (
    <Card className="rounded-3xl border border-border ring-0 [--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle className="font-display text-2xl font-medium tracking-tight">
          Welcome back
        </CardTitle>
        <CardDescription>Sign in to continue learning</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input id="email" name="email" type="email" required autoComplete="email" />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="password">Password</Label>
              <Link
                href={withNext("/forgot-password", next)}
                className="text-xs text-muted-foreground hover:text-primary"
              >
                Forgot password?
              </Link>
            </div>
            <Input
              id="password"
              name="password"
              type="password"
              required
              autoComplete="current-password"
            />
          </div>
          <Button type="submit" className="w-full rounded-full" disabled={loading}>
            {loading ? "Signing in…" : "Sign in"}
          </Button>
        </form>
        {google ? (
          <>
            <div className="flex items-center gap-3">
              <Separator className="flex-1" />
              <span className="text-xs text-muted-foreground">or</span>
              <Separator className="flex-1" />
            </div>
            <Button
              type="button"
              variant="outline"
              className="w-full rounded-full"
              onClick={onGoogle}
            >
              Continue with Google
            </Button>
          </>
        ) : null}
        <p className="text-center text-sm text-muted-foreground">
          New here?{" "}
          <Link
            href={withNext("/sign-up", next)}
            className="font-semibold text-primary hover:underline"
          >
            Create an account
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}

export function SignInForm({ google }: { google: boolean }) {
  return (
    <Suspense>
      <Form google={google} />
    </Suspense>
  );
}
