"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { sharePortfolio } from "@/actions/portfolio";
import { Button } from "@/components/ui/button";
import type { PortfolioVisibility } from "@/generated/prisma/enums";
import { PORTFOLIO_NOTICE } from "@/lib/consent/notices";

const CHOICES: Array<[PortfolioVisibility, string, string]> = [
  ["PRIVATE", "Hidden", "Only you see it. Its address answers as if there were no page."],
  ["UNLISTED", "Only by link", "Anyone who has the link can open it. Search engines are asked not to list it."],
  ["PUBLIC", "Public", "Anyone can open it. You can also let search engines list it."],
];

/** Who can open the page. The words of the yes stand above the button that gives it. */
export function ShareForm({
  address,
  visibility,
  inSearch,
  hiddenByStaff,
}: {
  address: string;
  visibility: PortfolioVisibility;
  inSearch: boolean;
  /** Then the person can only take back what they had chosen. */
  hiddenByStaff: boolean;
}) {
  const router = useRouter();
  const [choice, setChoice] = useState(visibility);
  const [search, setSearch] = useState(inSearch);
  const { execute, isPending } = useAction(sharePortfolio, {
    onSuccess: ({ input }) => {
      toast.success(input.visibility === "PRIVATE" ? "Hidden. Nobody else can open it now." : "Saved. Your page can be opened now.");
      router.refresh();
    },
    onError: ({ error }) => toast.error(error.serverError ?? "That did not work. Try again."),
  });
  const shared = visibility !== "PRIVATE";
  const unchanged = choice === visibility && (choice !== "PUBLIC" || search === inSearch);
  return (
    <form
      className="space-y-4 rounded-2xl border border-border bg-card p-5"
      onSubmit={(e) => {
        e.preventDefault();
        execute({ visibility: choice, inSearch: choice === "PUBLIC" && search });
      }}
    >
      <div className="text-sm">
        {hiddenByStaff ? (
          <p className="font-bold">Your page can be opened again once our staff allow it.</p>
        ) : shared ? (
          <p>
            Your page is open at{" "}
            <a href={address} className="font-bold break-all text-primary hover:underline">
              {address}
            </a>
          </p>
        ) : (
          <p className="font-bold">Your page is hidden.</p>
        )}
        <Link href="/learn/portfolio/preview" className="font-semibold text-primary hover:underline">
          See the page as others would see it
        </Link>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-bold">Who can open it?</legend>
        {CHOICES.filter(([value]) => !hiddenByStaff || value === "PRIVATE" || value === visibility).map(([value, label, hint]) => (
          <label key={value} className="flex items-start gap-2.5 text-sm">
            <input
              type="radio"
              name="visibility"
              value={value}
              checked={choice === value}
              onChange={() => setChoice(value)}
              className="mt-0.5 size-4 shrink-0 accent-primary"
            />
            <span>
              <span className="font-semibold">{label}.</span> <span className="text-muted-foreground">{hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {choice === "PUBLIC" ? (
        <label className="flex items-start gap-2.5 text-sm">
          <input
            type="checkbox"
            checked={search}
            onChange={(e) => setSearch(e.target.checked)}
            className="mt-0.5 size-4 shrink-0 accent-primary"
          />
          <span>Let search engines, such as Google, list my page. People who search for my name can then find it.</span>
        </label>
      ) : null}
      {choice !== "PRIVATE" ? <p className="text-sm text-muted-foreground">{PORTFOLIO_NOTICE}</p> : null}
      <Button type="submit" disabled={isPending || unchanged || (hiddenByStaff && choice !== "PRIVATE")}>
        {isPending ? "Saving…" : choice === "PRIVATE" ? "Hide my page" : shared ? "Save" : "I agree, share my page"}
      </Button>
    </form>
  );
}
