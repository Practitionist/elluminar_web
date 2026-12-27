"use client";

import { useAction } from "next-safe-action/hooks";
import type { ReactNode } from "react";
import { toast } from "sonner";

import { saveBillingDetails, savePurchaseOrder } from "@/actions/billing";
import { showActionError } from "@/app/(learn)/account/action-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { BillingDetails } from "@/lib/commerce/billing-details";
import { GST_STATES } from "@/lib/validation/gst";

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

/** For the organisation's owner in its settings, and for staff on a contract. */
export function BillingDetailsForm({
  tenantSlug,
  details,
}: {
  tenantSlug: string;
  details: BillingDetails;
}) {
  const { execute, isPending } = useAction(saveBillingDetails, {
    onSuccess: () => toast.success("Billing details saved"),
    onError: showActionError,
  });
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        execute({
          tenantSlug,
          legalName: text(form, "legalName"),
          billingAddress: text(form, "billingAddress"),
          stateCode: text(form, "stateCode"),
          gstin: text(form, "gstin").trim(),
          billingEmail: text(form, "billingEmail").trim(),
        });
      }}
    >
      <Field id="legalName" label="Legal name">
        <Input
          id="legalName"
          name="legalName"
          defaultValue={details.legalName ?? ""}
          maxLength={200}
          required
        />
      </Field>
      <Field id="billingAddress" label="Billing address, with PIN code">
        <Textarea
          id="billingAddress"
          name="billingAddress"
          defaultValue={details.billingAddress ?? ""}
          maxLength={500}
          rows={3}
          required
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="stateCode" label="State">
          <select
            id="stateCode"
            name="stateCode"
            defaultValue={details.stateCode ?? ""}
            required
            className="border-border bg-background h-9 w-full rounded-lg border px-2 text-sm"
          >
            <option value="" disabled>
              Pick a state
            </option>
            {Object.entries(GST_STATES)
              .sort(([, a], [, b]) => a.localeCompare(b))
              .map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
          </select>
        </Field>
        <Field id="gstin" label="GSTIN, if there is one">
          <Input id="gstin" name="gstin" defaultValue={details.gstin ?? ""} maxLength={15} />
        </Field>
      </div>
      <Field id="billingEmail" label="Billing contact's email">
        <Input
          id="billingEmail"
          name="billingEmail"
          type="email"
          defaultValue={details.billingEmail ?? ""}
          required
        />
      </Field>
      <p className="text-muted-foreground text-xs">
        Printed on documents issued from now on. Documents that exist already do not change.
      </p>
      <Button type="submit" disabled={isPending}>
        {isPending ? "Saving…" : "Save billing details"}
      </Button>
    </form>
  );
}

/** The buyer's own order number for one contract. */
export function PurchaseOrderForm({
  tenantSlug,
  licenseId,
  purchaseOrderRef,
}: {
  tenantSlug: string;
  licenseId: string;
  purchaseOrderRef: string | null;
}) {
  const { execute, isPending } = useAction(savePurchaseOrder, {
    onSuccess: () => toast.success("Purchase-order number saved"),
    onError: showActionError,
  });
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        execute({
          tenantSlug,
          licenseId,
          purchaseOrderRef: text(new FormData(e.currentTarget), "purchaseOrderRef"),
        });
      }}
    >
      <Field id="purchaseOrderRef" label="Purchase-order number">
        <Input
          id="purchaseOrderRef"
          name="purchaseOrderRef"
          defaultValue={purchaseOrderRef ?? ""}
          maxLength={60}
        />
      </Field>
      <Button type="submit" variant="outline" disabled={isPending}>
        {isPending ? "Saving…" : "Save"}
      </Button>
    </form>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}
