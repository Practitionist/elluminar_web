import Link from "next/link";

import { Label } from "@/components/ui/label";
import { ACCEPT_STATEMENT, AGE_QUESTION, LEGAL_EFFECTIVE_DATE } from "@/lib/consent/notices";

/**
 * The age question and the acceptance, shared by sign-up and the age gate. Nothing is pre-selected
 * and no date of birth is asked. The words are the ones recorded (`src/lib/consent/notices.ts`).
 * Read the answers with `form.get("isAdult")` and `form.get("acceptTerms")`.
 */
export function AgeAndTermsFields({ onAnswer }: { onAnswer?: (isAdult: boolean) => void }) {
  return (
    <>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{AGE_QUESTION}</legend>
        <div className="flex gap-6">
          {(["yes", "no"] as const).map((value) => (
            <Label key={value} className="flex items-center gap-2 font-normal">
              <input
                type="radio"
                name="isAdult"
                value={value}
                required
                className="accent-primary size-4"
                onChange={() => onAnswer?.(value === "yes")}
              />
              {value === "yes" ? "Yes" : "No"}
            </Label>
          ))}
        </div>
      </fieldset>
      <div className="space-y-1">
        <Label className="flex items-start gap-2 font-normal">
          <input type="checkbox" name="acceptTerms" className="accent-primary mt-0.5 size-4" />
          <span>{ACCEPT_STATEMENT}</span>
        </Label>
        <p className="text-muted-foreground text-xs">
          Read the{" "}
          <Link href="/terms" target="_blank" className="underline underline-offset-4">
            Terms of Service
          </Link>{" "}
          and the{" "}
          <Link href="/privacy" target="_blank" className="underline underline-offset-4">
            Privacy Policy
          </Link>{" "}
          (effective {LEGAL_EFFECTIVE_DATE}).
        </p>
      </div>
    </>
  );
}
