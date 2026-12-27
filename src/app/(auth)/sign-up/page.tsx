"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { AgeAndTermsFields } from "@/components/auth/age-and-terms-fields";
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
import { authClient } from "@/lib/auth/client";
import { MIN_PASSWORD_LENGTH, PASSWORD_TOO_SHORT_MESSAGE } from "@/lib/auth/password-rules";
import { safeNextPath } from "@/lib/auth/safe-redirect";
import { ACCEPT_REQUIRED_MESSAGE, UNDER_AGE_MESSAGE } from "@/lib/consent/notices";

const signUpSchema = z.object({
  name: z.string().min(2, "Tell us your name"),
  email: z.email("Enter a valid email"),
  password: z.string().min(MIN_PASSWORD_LENGTH, PASSWORD_TOO_SHORT_MESSAGE),
});

/** Sent with the sign-up and again with the code (src/lib/auth/index.ts). */
const ANSWERS = { isAdult: true, acceptTerms: true } as const;

function SignUpForm() {
  // Someone invited to a college or company comes from its invitation and goes back to it.
  const next = safeNextPath(useSearchParams().get("next"));
  const [loading, setLoading] = useState(false);
  const [underAge, setUnderAge] = useState(false);
  const [created, setCreated] = useState<{ email: string; password: string } | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    // A "no" stops here: nothing is sent, so nothing is stored.
    if (form.get("isAdult") !== "yes") return setUnderAge(true);
    if (!form.get("acceptTerms")) return void toast.error(ACCEPT_REQUIRED_MESSAGE);
    const parsed = signUpSchema.safeParse({
      name: form.get("name"),
      email: form.get("email"),
      password: form.get("password"),
    });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? "Check your details");
      return;
    }
    setLoading(true);
    // The server refuses the request without both answers (src/lib/auth/index.ts).
    const body = { ...parsed.data, ...ANSWERS };
    const { error } = await authClient.signUp.email(body);
    setLoading(false);
    if (error) {
      toast.error(error.message ?? "Sign up failed");
      return;
    }
    setCreated(parsed.data);
  }

  if (created) return <EmailCodeForm {...created} answers={ANSWERS} next={next} />;

  return (
    <Card className="rounded-3xl border border-border ring-0 [--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle className="font-display text-2xl font-medium tracking-tight">
          Create your account
        </CardTitle>
        <CardDescription>
          Learn from technical courses. Prove it with mentor-reviewed work.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="name">Name</Label>
            <Input id="name" name="name" required autoComplete="name" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input id="email" name="email" type="email" required autoComplete="email" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              name="password"
              type="password"
              required
              autoComplete="new-password"
              minLength={MIN_PASSWORD_LENGTH}
              aria-describedby="password-hint"
            />
            <p id="password-hint" className="text-xs text-muted-foreground">
              At least {MIN_PASSWORD_LENGTH} characters.
            </p>
          </div>
          <AgeAndTermsFields onAnswer={(isAdult) => setUnderAge(!isAdult)} />
          {underAge ? (
            <p role="status" className="text-sm text-muted-foreground">
              {UNDER_AGE_MESSAGE}
            </p>
          ) : (
            <Button type="submit" className="w-full rounded-full" disabled={loading}>
              {loading ? "Creating account…" : "Create account"}
            </Button>
          )}
        </form>
        <p className="text-center text-sm text-muted-foreground">
          Already have an account?{" "}
          <Link
            href={`/sign-in?next=${encodeURIComponent(next)}`}
            className="font-semibold text-primary hover:underline"
          >
            Sign in
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}

export default function SignUpPage() {
  return (
    <Suspense>
      <SignUpForm />
    </Suspense>
  );
}
