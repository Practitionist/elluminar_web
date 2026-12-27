"use client";

import { useAction } from "next-safe-action/hooks";

import { findComplaint } from "@/actions/complaints";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function ComplaintLookup() {
  const { execute, isPending, result } = useAction(findComplaint);
  const found = result.data;
  const problem = result.serverError ?? result.validationErrors?.email?._errors?.[0];

  return (
    <div className="space-y-4 rounded-2xl border border-border bg-card p-5">
      <form
        className="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          execute({ number: String(form.get("number")), email: String(form.get("email")) });
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="lookup-number">Complaint number</Label>
          <Input id="lookup-number" name="number" required maxLength={20} placeholder="C-XXXX-XXXX" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="lookup-email">Email address you gave</Label>
          <Input id="lookup-email" name="email" type="email" required maxLength={200} />
        </div>
        <Button type="submit" variant="outline" disabled={isPending}>
          {isPending ? "Looking…" : "Look it up"}
        </Button>
      </form>
      {problem ? (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      ) : null}
      {found ? (
        <div role="status" className="space-y-1 text-sm">
          <p className="font-semibold text-foreground">
            {found.number}: {found.status}
          </p>
          <p>
            Received {found.received}.{" "}
            {found.closed ? `Closed ${found.closed}.` : `You get an answer by ${found.answerBy}.`}
          </p>
          <pre className="rounded-xl bg-muted/60 p-4 whitespace-pre-wrap break-words text-foreground">
            {found.copy}
          </pre>
          {found.answer ? <p className="font-semibold text-foreground">Our answer:</p> : null}
          {found.answer ? <p className="whitespace-pre-line text-foreground">{found.answer}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
