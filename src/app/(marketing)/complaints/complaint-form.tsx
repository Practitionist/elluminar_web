"use client";

import Link from "next/link";
import { useAction } from "next-safe-action/hooks";
import { useState } from "react";

import { submitComplaint } from "@/actions/complaints";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { ComplaintKind } from "@/generated/prisma/enums";
import { COMPLAINT_KINDS } from "@/lib/complaints/kinds";

const KINDS = Object.entries(COMPLAINT_KINDS) as [ComplaintKind, string][];

export function ComplaintForm({
  account,
  dataPage,
}: {
  account: { name: string; email: string } | null;
  /** People can get a copy of their data and erase their account themselves. */
  dataPage: boolean;
}) {
  const [kind, setKind] = useState<ComplaintKind | "">("");
  const { execute, isPending, result, reset } = useAction(submitComplaint);
  const errors = result.validationErrors;
  const sent = result.data;

  if (sent) {
    return (
      <div role="status" className="space-y-3 rounded-2xl border border-success/30 bg-card p-5">
        <p className="text-lg font-extrabold text-foreground">Your complaint number is {sent.number}</p>
        <p>
          {sent.mailed
            ? sent.copyMailed
              ? `We have emailed this copy to ${sent.email}.`
              : `This is your copy: please print or save it. We have emailed the number to ${sent.email}. With it you can read this copy again below.`
            : `This is your copy: please print or save it. We could not send an email to ${sent.email} now. With the number you can read this copy again below.`}
        </p>
        <pre className="overflow-x-auto rounded-xl bg-muted/60 p-4 text-sm whitespace-pre-wrap break-words text-foreground">
          {sent.copy}
        </pre>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => window.print()}>
            Print or save it
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setKind("");
              reset();
            }}
          >
            Send another one
          </Button>
        </div>
      </div>
    );
  }

  const problem = (id: string, messages: string[] | undefined) =>
    messages?.[0] ? (
      <p id={`${id}-problem`} role="alert" className="text-sm text-destructive">
        {messages[0]}
      </p>
    ) : null;

  return (
    <form
      className="space-y-4 rounded-2xl border border-border bg-card p-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!kind) return;
        const form = new FormData(e.currentTarget);
        const value = (name: string) => String(form.get(name) ?? "");
        execute({
          kind,
          name: value("name"),
          email: account?.email ?? value("email"),
          reference: value("reference"),
          text: value("text"),
          leaveEmpty: value("leaveEmpty"),
        });
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="complaint-kind">What is it about?</Label>
        <select
          id="complaint-kind"
          required
          value={kind}
          onChange={(e) => setKind(e.target.value as ComplaintKind)}
          className="h-9 w-full rounded-lg border border-input bg-transparent px-2.5 text-base text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm"
        >
          <option value="" disabled>
            Choose one
          </option>
          {KINDS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        {kind === "PERSONAL_DATA" && dataPage ? (
          <p>
            For a copy of your data or to erase your account, use{" "}
            <Link href="/account/data" className="font-semibold text-primary underline underline-offset-4">
              Your data
            </Link>{" "}
            in your account: it is faster. If you can&rsquo;t sign in, or for anything else, write to us here.
          </p>
        ) : null}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="complaint-name">Your name</Label>
        <Input
          id="complaint-name"
          name="name"
          required
          maxLength={100}
          autoComplete="name"
          defaultValue={account?.name ?? ""}
        />
        {problem("complaint-name", errors?.name?._errors)}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="complaint-email">Your email address</Label>
        <Input
          id="complaint-email"
          name="email"
          type="email"
          required
          maxLength={200}
          autoComplete="email"
          defaultValue={account?.email ?? ""}
          readOnly={account !== null}
        />
        {problem("complaint-email", errors?.email?._errors)}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="complaint-reference">Order number, or the link of the page (optional)</Label>
        <Input id="complaint-reference" name="reference" maxLength={300} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="complaint-text">What is wrong, and what should we do?</Label>
        <Textarea id="complaint-text" name="text" required minLength={10} maxLength={5000} rows={6} />
        <p className="text-xs">
          Don&rsquo;t write passwords or card numbers, and don&rsquo;t send the picture itself: the
          link is enough.
        </p>
        {problem("complaint-text", errors?.text?._errors)}
      </div>
      <div aria-hidden className="absolute -left-[9999px]">
        <label>
          Leave this empty
          <input name="leaveEmpty" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      {result.serverError ? (
        <p role="alert" className="text-sm text-destructive">
          {result.serverError}
        </p>
      ) : null}
      <Button type="submit" disabled={isPending}>
        {isPending ? "Sending…" : "Send complaint"}
      </Button>
    </form>
  );
}
