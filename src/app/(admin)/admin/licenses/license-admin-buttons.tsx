"use client";

import { useAction } from "next-safe-action/hooks";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import {
  activateLicense,
  confirmLicenseValue,
  recordLicensePayment,
  setLicenseCreditAllowance,
} from "@/actions/license";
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

type Outcome = { error: { serverError?: string } };
const showError = ({ error }: Outcome) => toast.error(error.serverError ?? "Failed");

export function LicenseAdminButtons({
  licenseId,
  status,
  isPool,
  valueRupees,
  allowanceRupees,
}: {
  licenseId: string;
  status: string;
  isPool: boolean;
  /** The confirmed value, or the buyer's proposal while there is none. */
  valueRupees?: number;
  allowanceRupees: number;
}) {
  const [open, setOpen] = useState<"value" | "payment" | "allowance" | "activate" | null>(null);
  const close = () => setOpen(null);
  const confirmValue = useAction(confirmLicenseValue, {
    onSuccess: ({ data }) => {
      toast.success(data.activated ? "Value confirmed — license activated" : "Value confirmed");
      close();
    },
    onError: showError,
  });
  const payment = useAction(recordLicensePayment, {
    onSuccess: ({ data }) => {
      toast.success(data.activated ? "Payment recorded — license activated" : "Payment recorded");
      close();
    },
    onError: showError,
  });
  const allowance = useAction(setLicenseCreditAllowance, {
    onSuccess: () => {
      toast.success("Allowance saved");
      close();
    },
    onError: showError,
  });
  const activate = useAction(activateLicense, {
    onSuccess: () => {
      toast.success("License activated");
      close();
    },
    onError: showError,
  });

  const draft = status === "DRAFT";
  if (!draft && status !== "ACTIVE") return null;
  const dialog = (name: NonNullable<typeof open>) => ({
    open: open === name,
    onOpenChange: (next: boolean) => setOpen(next ? name : null),
  });

  return (
    <div className="flex flex-wrap justify-end gap-2">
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
            reference: String(form.get("reference") ?? "").trim(),
          })
        }
      >
        <AmountField id="amount" label="Amount received (₹)" defaultValue={valueRupees} />
        <div className="space-y-2">
          <Label htmlFor="reference">Bank/UTR reference</Label>
          <Input id="reference" name="reference" maxLength={120} required />
        </div>
      </FormDialog>
      {isPool && (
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
      {draft && (
        <FormDialog
          {...dialog("activate")}
          trigger="Activate (pilot)"
          title="Activate before it is paid"
          submit="Activate"
          pending={activate.isPending}
          onSubmit={(form) =>
            activate.execute({ licenseId, reason: String(form.get("reason") ?? "") })
          }
        >
          <ReasonField />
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
      <Label htmlFor="reason">Why (kept in the audit log)</Label>
      <Textarea id="reason" name="reason" minLength={10} maxLength={500} rows={3} required />
    </div>
  );
}
