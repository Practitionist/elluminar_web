"use client";

import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { saveCompanyDetails } from "@/actions/company";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { COMPANY_FIELD_NAMES, COMPANY_FIELDS, type CompanyField } from "@/lib/company-fields";

const TYPE: Partial<Record<CompanyField, string>> = {
  sellerEmail: "email",
  sellerPhone: "tel",
  grievanceEmail: "email",
  grievancePhone: "tel",
};

export function CompanyForm({ defaults }: { defaults: Partial<Record<CompanyField, string>> }) {
  const { execute, isPending, result } = useAction(saveCompanyDetails, {
    onSuccess: () => toast.success("Saved. The site shows it now."),
    onError: ({ error }) => toast.error(error.serverError ?? "Check the marked fields."),
  });

  return (
    <form
      className="space-y-4 rounded-2xl border border-border bg-card p-5"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const value = (field: CompanyField) => String(form.get(field) ?? "").trim();
        execute(
          Object.fromEntries(COMPANY_FIELD_NAMES.map((f) => [f, value(f)])) as Record<
            CompanyField,
            string
          >,
        );
      }}
    >
      {COMPANY_FIELD_NAMES.map((field) => {
        const problem = result.validationErrors?.[field]?._errors?.[0];
        const shared = {
          id: field,
          name: field,
          defaultValue: defaults[field],
          "aria-invalid": problem !== undefined,
          "aria-describedby": problem ? `${field}-problem` : undefined,
        };
        return (
          <div key={field} className="space-y-1.5">
            <Label htmlFor={field}>{COMPANY_FIELDS[field]}</Label>
            {field === "sellerAddress" ? (
              <Textarea {...shared} rows={3} />
            ) : (
              <Input {...shared} type={TYPE[field] ?? "text"} />
            )}
            {problem ? (
              <p id={`${field}-problem`} role="alert" className="text-sm text-destructive">
                {problem}
              </p>
            ) : null}
          </div>
        );
      })}
      <Button type="submit" disabled={isPending}>
        {isPending ? "Saving…" : "Save"}
      </Button>
    </form>
  );
}
