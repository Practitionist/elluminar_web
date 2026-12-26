"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { importRoster } from "@/actions/roster";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ROSTER_MAX_ROWS } from "@/lib/validation/enterprise";

export function RosterImportForm({
  tenantSlug,
  licenseId,
}: {
  tenantSlug: string;
  licenseId: string;
}) {
  const [open, setOpen] = useState(false);
  const [rejected, setRejected] = useState<Array<{ email: string; reason: string }>>([]);

  const { execute, isPending } = useAction(importRoster, {
    onSuccess({ data }) {
      if (!data) return;
      toast.success(
        `Imported: ${data.invited} invited, ${data.alreadySeated} already seated` +
          (data.rejected.length ? `, ${data.rejected.length} rejected` : ""),
      );
      setRejected(data.rejected);
      if (data.rejected.length === 0) setOpen(false);
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Import failed"),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button variant="outline" size="sm" className="rounded-full">
            Import CSV
          </Button>
        }
      />
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Import roster</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            setRejected([]);
            if (!form.get("allAdults")) {
              return void toast.error("Confirm that everyone listed is 18 or older.");
            }
            execute({ tenantSlug, licenseId, csv: String(form.get("csv")), allAdults: true });
          }}
          className="space-y-4"
        >
          <div className="space-y-2">
            <Label htmlFor="csv">Paste CSV — one `email,name` per line</Label>
            <Textarea
              id="csv"
              name="csv"
              rows={8}
              required
              placeholder={"email,name\npriya@acme.com,Priya Sharma\nrohan@acme.com,Rohan Iyer"}
              className="font-mono text-xs"
            />
          </div>
          <Label className="flex items-start gap-2 font-normal">
            <input
              type="checkbox"
              name="allAdults"
              required
              className="accent-primary mt-0.5 size-4"
            />
            <span>I confirm that everyone listed here is 18 or older.</span>
          </Label>
          {rejected.length > 0 && (
            <div className="max-h-32 space-y-1 overflow-y-auto rounded-xl border border-destructive/20 bg-destructive-subtle p-3 text-xs text-destructive-subtle-foreground">
              {rejected.map((r, i) => (
                <p key={i}>
                  <span className="font-mono">{r.email}</span> — {r.reason}
                </p>
              ))}
            </div>
          )}
          <Button type="submit" disabled={isPending} className="w-full rounded-full">
            {isPending ? "Importing…" : "Import"}
          </Button>
          <p className="text-xs text-muted-foreground">
            Up to {ROSTER_MAX_ROWS} people per file; importing the same file again changes
            nothing. Each person gets an email, and their seat activates when they accept. Someone
            who changed their email address keeps their one seat: they count as already seated under
            the old address and the new one.
          </p>
        </form>
      </DialogContent>
    </Dialog>
  );
}
