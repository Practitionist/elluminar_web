"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";

import { chooseNotice } from "@/actions/notifications";
import { Switch } from "@/components/ui/switch";
import type { NoticeChannel } from "@/generated/prisma/enums";
import type { NoticeKind } from "@/lib/notices/kinds";

import { showActionError } from "../action-error";

export function ChoiceSwitch({
  kind,
  channel,
  initial,
  label,
}: {
  kind: NoticeKind;
  channel: NoticeChannel;
  initial: boolean;
  /** Which kind and which way, for a screen reader. */
  label: string;
}) {
  const [on, setOn] = useState(initial);
  const { execute, isPending } = useAction(chooseNotice, {
    onError: (result) => {
      setOn((now) => !now);
      showActionError(result);
    },
  });
  return (
    <Switch
      aria-label={label}
      checked={on}
      disabled={isPending}
      onCheckedChange={(next) => {
        setOn(next);
        execute({ kind, channel, on: next });
      }}
    />
  );
}
