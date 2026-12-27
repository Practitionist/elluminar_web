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

/** Asks for the reason of a decision that somebody outside the staff will read. */
export function ReasonDialog({
  label,
  title,
  effect,
  reader = "The studio",
  about,
  max = REASON_MAX,
  disabled,
  onConfirm,
}: {
  label: string;
  title: string;
  /** What happens when staff confirm. */
  effect: string;
  /** Who reads the reason. */
  reader?: string;
  /** Said to screen readers in place of `label`, where a page has several alike. */
  about?: string;
  max?: number;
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
          <Button size="sm" variant="outline" disabled={disabled} aria-label={about}>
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
          <Label htmlFor={id}>Why? {reader} reads exactly this.</Label>
          <Textarea
            id={id}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={max}
            aria-describedby={`${id}-help`}
            required
          />
          <p id={`${id}-help`} className="text-xs text-muted-foreground">
            Write no notes for our team and no names of other people here.
          </p>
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
