"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { chooseQuietHours } from "@/actions/notifications";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { clock, DEFAULT_QUIET_HOURS, type QuietHours } from "@/lib/notices/quiet-hours";

import { showActionError } from "../action-error";

const HALF_HOURS = Array.from({ length: 48 }, (_, i) => i * 30);

function TimeSelect({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-9 rounded-md border border-input bg-background px-2 text-sm"
      >
        {HALF_HOURS.map((minute) => (
          <option key={minute} value={minute}>
            {clock(minute)}
          </option>
        ))}
      </select>
    </label>
  );
}

export function QuietHoursForm({ initial }: { initial: QuietHours | null }) {
  const [saved, setSaved] = useState(initial);
  const [on, setOn] = useState(initial !== null);
  const [hours, setHours] = useState(initial ?? DEFAULT_QUIET_HOURS ?? { from: 0, until: 0 });
  const quiet = on ? hours : null;
  const save = useAction(chooseQuietHours, {
    onSuccess: ({ input }) => {
      setSaved(input.quiet);
      toast.success(input.quiet ? "Quiet hours saved." : "You have no quiet hours now.");
    },
    onError: showActionError,
  });
  const changed = quiet?.from !== saved?.from || quiet?.until !== saved?.until;
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        save.execute({ quiet });
      }}
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="text-sm font-bold">Quiet hours</div>
          <p className="text-xs text-muted-foreground">
            What can wait comes when they end. Codes, receipts, and a class that starts soon or has moved don&apos;t wait.
          </p>
        </div>
        <Switch aria-label="Quiet hours" checked={on} onCheckedChange={setOn} />
      </div>
      <div className="flex flex-wrap items-center gap-4">
        {on ? (
          <>
            <TimeSelect label="From" value={hours.from} onChange={(from) => setHours({ ...hours, from })} />
            <TimeSelect label="to" value={hours.until} onChange={(until) => setHours({ ...hours, until })} />
          </>
        ) : null}
        {changed ? (
          <Button type="submit" size="sm" className="rounded-full" disabled={save.isPending}>
            Save
          </Button>
        ) : null}
      </div>
    </form>
  );
}
