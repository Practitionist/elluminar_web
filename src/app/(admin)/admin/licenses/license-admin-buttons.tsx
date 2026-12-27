"use client";

import { useAction } from "next-safe-action/hooks";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import {
  activateLicense,
  cancelLicense,
  confirmLicenseValue,
  recordLicensePayment,
  setLicenseCreditAllowance,
} from "@/actions/license";
import { showActionError } from "@/app/(learn)/account/action-error";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export function LicenseAdminButtons({
  tenantSlug,
  licenseId,
  status,
  takesPayment,
  isPool,
  valueRupees,
  owedRupees,
  allowanceRupees,
  dueOn,
}: {
  tenantSlug: string;
  licenseId: string;
  status: string;
  /** Money can arrive for any contract, also one that is over. Never for a free trial. */
  takesPayment: boolean;
  isPool: boolean;
  /** The confirmed value, or the buyer's proposal while there is none. */
  valueRupees?: number;
  /** What is left to pay of the confirmed value. */
  owedRupees?: number;
  allowanceRupees: number;
  /** The due date of the open proforma, in words; null without one or once it has passed. */
  dueOn: string | null;
}) {
  const [open, setOpen] = useState<
    "value" | "payment" | "allowance" | "activate" | "cancel" | null
  >(null);
  const close = () => setOpen(null);
  const confirmValue = useAction(confirmLicenseValue, {
    onSuccess: ({ data }) => {
      toast.success(data.activated ? "Value confirmed: the contract is active" : "Value confirmed");
      close();
    },
    onError: showActionError,
  });
  const payment = useAction(recordLicensePayment, {
    onSuccess: ({ data }) => {
      toast.success(
        data.activated ? "Payment recorded: the contract is active" : "Payment recorded",
      );
      close();
    },
    onError: showActionError,
  });
  const allowance = useAction(setLicenseCreditAllowance, {
    onSuccess: () => {
      toast.success("Allowance saved");
      close();
    },
    onError: showActionError,
  });
  const activate = useAction(activateLicense, {
    onSuccess: () => {
      toast.success("Students can start");
      close();
    },
    onError: showActionError,
  });

  const cancel = useAction(cancelLicense, {
    onSuccess: () => {
      toast.success("Contract cancelled");
      close();
    },
    onError: showActionError,
  });

  const draft = status === "DRAFT";
  const running = draft || status === "ACTIVE";
  const dialog = (name: NonNullable<typeof open>) => ({
    open: open === name,
    onOpenChange: (next: boolean) => setOpen(next ? name : null),
  });

  return (
    <div className="flex flex-wrap gap-2">
      {draft && (
        <FormDialog
          {...dialog("value")}
          trigger="Confirm value"
          title="Confirm contract value"
          submit="Confirm"
          pending={confirmValue.isPending}
          onSubmit={(form) =>
            confirmValue.execute({ licenseId, valueRupees: Number(form.get("value")) })
          }
        >
          <AmountField
            id="value"
            label="What the contract is worth (₹)"
            defaultValue={valueRupees}
          />
        </FormDialog>
      )}
      {takesPayment && (
        <FormDialog
          {...dialog("payment")}
          trigger="Record payment"
          title="Record contract payment"
          submit="Record"
          pending={payment.isPending}
          onSubmit={(form) =>
            payment.execute({
              licenseId,
              amountRupees: Number(form.get("amount")),
              taxDeductedRupees: Number(form.get("deducted") || 0),
              acceptExcess: form.get("excess") === "on",
              reference: String(form.get("reference") ?? "").trim(),
            })
          }
        >
          <AmountField
            id="amount"
            label="Amount that reached our account (₹)"
            min={0}
            defaultValue={owedRupees || undefined}
          />
          <AmountField
            id="deducted"
            label="Income tax they deducted, TDS (₹)"
            min={0}
            defaultValue={0}
          />
          <p className="text-muted-foreground text-xs">
            Both count towards the contract and are on the invoice. Only the first is money
            received.
          </p>
          <div className="space-y-2">
            <Label htmlFor="reference">Bank/UTR reference</Label>
            <Input id="reference" name="reference" maxLength={120} required />
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="excess" className="mt-1" />I checked: this money arrived,
            although it is more than what is left to pay
          </label>
        </FormDialog>
      )}
      {running && isPool && (
        <FormDialog
          {...dialog("allowance")}
          trigger="Allowance"
          title="Allow spending before payment"
          submit="Save"
          pending={allowance.isPending}
          onSubmit={(form) =>
            allowance.execute({
              licenseId,
              allowanceRupees: Number(form.get("allowance")),
              reason: String(form.get("reason") ?? ""),
            })
          }
        >
          <AmountField
            id="allowance"
            label="On top of the money received (₹)"
            min={0}
            defaultValue={allowanceRupees}
          />
          <ReasonField />
        </FormDialog>
      )}
      {draft && dueOn && (
        <FormDialog
          {...dialog("activate")}
          trigger="Start before payment"
          title="Let students start before it is paid"
          submit="Let them start"
          pending={activate.isPending}
          onSubmit={(form) =>
            activate.execute({ licenseId, reason: String(form.get("reason") ?? "") })
          }
        >
          <p className="text-muted-foreground text-sm">
            The payment is then due on {dueOn}, the date of the proforma. We remind you before it
            and when it is late. Nothing stops by itself.
            {isPool ? " A credit pool also needs an allowance, or there is nothing to spend." : ""}
          </p>
          <ReasonField />
        </FormDialog>
      )}
      {running && (
        <FormDialog
          {...dialog("cancel")}
          trigger={takesPayment ? "Cancel contract" : "End the trial now"}
          title={takesPayment ? "Cancel this contract" : "End this free trial now"}
          submit={takesPayment ? "Cancel the contract" : "End the trial"}
          pending={cancel.isPending}
          onSubmit={() => cancel.execute({ tenantSlug, licenseId })}
        >
          <p className="text-muted-foreground text-sm">
            This can&apos;t be undone. Students lose the courses they had from it. Unfinished
            projects are withdrawn, and their students are told. Finished projects and certificates
            stay. Money already received is not refunded by this. If students started before the
            payment, what is left to pay is still owed.
          </p>
        </FormDialog>
      )}
    </div>
  );
}

function FormDialog({
  open,
  onOpenChange,
  trigger,
  title,
  submit,
  pending,
  onSubmit,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: string;
  title: string;
  submit: string;
  pending: boolean;
  onSubmit: (form: FormData) => void;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger
        render={
          <Button size="sm" variant="outline">
            {trigger}
          </Button>
        }
      />
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit(new FormData(e.currentTarget));
          }}
          className="space-y-4"
        >
          {children}
          <Button type="submit" disabled={pending} className="w-full">
            {pending ? "Saving…" : submit}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AmountField({
  id,
  label,
  min = 1,
  defaultValue,
}: {
  id: string;
  label: string;
  min?: number;
  defaultValue?: number;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        name={id}
        type="number"
        min={min}
        step="0.01"
        defaultValue={defaultValue}
        required
      />
    </div>
  );
}

function ReasonField() {
  return (
    <div className="space-y-2">
      <Label htmlFor="reason">Why (kept on the contract)</Label>
      <Textarea id="reason" name="reason" minLength={10} maxLength={500} rows={3} required />
    </div>
  );
}
