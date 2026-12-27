"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { allowPortfolio, hidePortfolio } from "@/actions/portfolio";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { HIDING_REASONS, hidingReason } from "@/lib/portfolio/rules";

/** The page as staff have it on theirs. One that changed since is not touched. */
type About = { portfolioId: string; seen: string };

export function AllowPortfolioButton({ portfolioId, seen }: About) {
  const router = useRouter();
  const allow = useAction(allowPortfolio, {
    onSuccess: () => {
      toast.success("Allowed, and they have been told.");
      router.refresh();
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  return (
    <Button size="sm" disabled={allow.isPending} onClick={() => allow.execute({ portfolioId, seen: new Date(seen) })}>
      Allow it again
    </Button>
  );
}

export function HidePortfolioDialog({ portfolioId, seen }: About) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const hide = useAction(hidePortfolio, {
    onSuccess: () => {
      toast.success("Hidden, and they have been told.");
      setOpen(false);
      router.refresh();
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button size="sm" variant="outline">
            Hide it
          </Button>
        }
      />
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Hide this page?</DialogTitle>
        </DialogHeader>
        <p className="text-sm">
          Choose why. Nobody else can open it from now on. Its person reads the reason, and you are told when they
          change the page. You can allow it again at any time.
        </p>
        <div className="space-y-2">
          {HIDING_REASONS.map((reason) => (
            <Button
              key={reason}
              variant="outline"
              className="h-auto w-full whitespace-normal py-2"
              disabled={hide.isPending}
              onClick={() => hide.execute({ portfolioId, seen: new Date(seen), reason })}
            >
              {hidingReason(reason)}
            </Button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
