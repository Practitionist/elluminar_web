"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import {
  cancelContractProforma,
  issueContractProforma,
  remindAboutContractProforma,
  sendContractProforma,
} from "@/actions/proforma";
import { showActionError } from "@/app/(learn)/account/action-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { parseIstDayEnd } from "@/lib/ist";

const answers = (done: string) => ({
  onSuccess: () => void toast.success(done),
  onError: showActionError,
});

export function ProformaButtons({
  licenseId,
  blockers,
  open,
}: {
  licenseId: string;
  /** Why no proforma can be issued now. */
  blockers: string[];
  open: {
    id: string;
    number: string;
    sent: boolean;
    /** Not while the contract runs: the proforma holds its due date. */
    canWithdraw: boolean;
    paid: boolean;
  } | null;
}) {
  const issue = useAction(issueContractProforma, answers("Proforma issued"));
  const send = useAction(sendContractProforma, answers("Proforma sent"));
  const remind = useAction(remindAboutContractProforma, answers("Reminder sent"));
  const withdraw = useAction(cancelContractProforma, answers("Proforma withdrawn"));
  const busy = issue.isPending || send.isPending || remind.isPending || withdraw.isPending;

  return (
    <div className="space-y-4">
      {open && !open.paid && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} onClick={() => send.execute({ proformaId: open.id })}>
            {open.sent ? "Send it again" : "Email it to the billing contact"}
          </Button>
          {open.sent && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => remind.execute({ proformaId: open.id })}
            >
              Send a reminder
            </Button>
          )}
          {open.canWithdraw && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                if (
                  window.confirm(`Withdraw ${open.number}? It stays readable, marked as withdrawn.`)
                ) {
                  withdraw.execute({ proformaId: open.id });
                }
              }}
            >
              Withdraw
            </Button>
          )}
        </div>
      )}
      {blockers.length > 0 ? (
        <ul className="text-muted-foreground list-disc space-y-1 pl-5 text-sm">
          {blockers.map((blocker) => (
            <li key={blocker}>{blocker}</li>
          ))}
        </ul>
      ) : (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const dueAt = parseIstDayEnd(String(new FormData(e.currentTarget).get("dueAt")));
            issue.execute({ licenseId, dueAt, replacesId: open?.id ?? null });
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="dueAt">Please pay by</Label>
            <Input id="dueAt" name="dueAt" type="date" required />
          </div>
          <Button type="submit" variant={open ? "outline" : "default"} disabled={busy}>
            {issue.isPending ? "Issuing…" : open ? "Issue a new version" : "Issue a proforma"}
          </Button>
          {open && (
            <p className="text-muted-foreground basis-full text-xs">
              A new version takes today&apos;s billing details, purchase order and bank account, and
              replaces {open.number}.
            </p>
          )}
        </form>
      )}
    </div>
  );
}
