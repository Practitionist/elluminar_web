"use client";

import { useId, useState } from "react";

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
import { REASON_MAX, REASON_MIN } from "@/lib/validation/moderation";

/** Asks for the reason of a decision that the studio will read. */
export function ReasonDialog({
  label,
  title,
  effect,
  disabled,
  onConfirm,
}: {
  label: string;
  title: string;
  /** What happens when staff confirm. */
  effect: string;
  disabled: boolean;
  /** True when it worked. Otherwise the dialog stays open, with the text. */
  onConfirm: (reason: string) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const id = useId();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button size="sm" variant="outline" disabled={disabled}>
            {label}
          </Button>
        }
      />
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <p className="text-sm">{effect}</p>
        <div className="space-y-2">
          <Label htmlFor={id}>Why? The studio reads exactly this.</Label>
          <Textarea
            id={id}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={REASON_MAX}
            required
          />
        </div>
        <Button
          disabled={disabled || reason.trim().length < REASON_MIN}
          onClick={async () => {
            if (await onConfirm(reason)) setOpen(false);
          }}
        >
          {label}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
