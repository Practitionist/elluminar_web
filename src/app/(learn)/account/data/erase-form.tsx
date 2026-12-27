"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { requestErasure } from "@/actions/privacy";
import { Button } from "@/components/ui/button";
import { REMOVE_CERTIFICATES, UNDERSTOOD } from "@/lib/privacy/words";

import { showActionError } from "../action-error";
import { PasswordField, passwordOf } from "./password-field";

export function EraseForm({ needsPassword }: { needsPassword: boolean }) {
  const router = useRouter();
  const [understood, setUnderstood] = useState(false);
  const erase = useAction(requestErasure, {
    onSuccess: ({ data }) => {
      toast.success(
        data?.mailed
          ? `Your account will be erased after ${data.on}. We have sent you an email.`
          : `Your account will be erased after ${data?.on}. You can stop it on this page.`,
      );
      router.refresh();
    },
    onError: showActionError,
  });
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!understood) return;
        erase.execute({
          password: passwordOf(e.currentTarget),
          removeCertificates: new FormData(e.currentTarget).has("removeCertificates"),
          understood,
        });
      }}
    >
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="removeCertificates" className="mt-0.5 size-4 shrink-0 accent-primary" />
        {REMOVE_CERTIFICATES}
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={understood}
          onChange={(e) => setUnderstood(e.target.checked)}
          className="mt-0.5 size-4 shrink-0 accent-primary"
        />
        {UNDERSTOOD}
      </label>
      {needsPassword ? <PasswordField id="erase-password" /> : null}
      <Button type="submit" variant="destructive" className="rounded-full" disabled={!understood || erase.isPending}>
        {erase.isPending ? "Sending…" : "Erase my account"}
      </Button>
    </form>
  );
}
