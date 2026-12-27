"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { saveBankDetails } from "@/actions/billing";
import { showActionError } from "@/app/(learn)/account/action-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const FIELDS = [
  ["bankAccountName", "Account name"],
  ["bankName", "Bank and branch"],
  ["bankAccountNumber", "Account number"],
  ["bankIfsc", "IFSC"],
] as const;
type Field = (typeof FIELDS)[number][0];

export function BankDetailsForm({ details }: { details: Record<Field, string | null> }) {
  const { execute, isPending } = useAction(saveBankDetails, {
    onSuccess: ({ data }) => {
      toast.success("Bank details saved");
      if (data.notReached > 0) {
        toast.warning(`${data.notReached} of the staff could not be emailed. Tell them yourself.`);
      }
    },
    onError: showActionError,
  });
  return (
    <form
      className="grid gap-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const value = (name: Field) => String(form.get(name) ?? "");
        execute({
          bankAccountName: value("bankAccountName"),
          bankName: value("bankName"),
          bankAccountNumber: value("bankAccountNumber"),
          bankIfsc: value("bankIfsc"),
        });
      }}
    >
      {FIELDS.map(([name, label]) => (
        <div key={name} className="space-y-2">
          <Label htmlFor={name}>{label}</Label>
          <Input
            id={name}
            name={name}
            defaultValue={details[name] ?? ""}
            autoComplete="off"
            required
          />
        </div>
      ))}
      <Button type="submit" disabled={isPending} className="sm:col-span-2">
        {isPending ? "Saving…" : "Save bank details"}
      </Button>
    </form>
  );
}
