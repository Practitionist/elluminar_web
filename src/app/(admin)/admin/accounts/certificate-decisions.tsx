"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { restoreCertificate, revokeCertificate } from "@/actions/certificates";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  CERTIFICATE_NOTE_MAX,
  CERTIFICATE_NOTE_MIN,
  CERTIFICATE_REASON_CODES,
  CERTIFICATE_REASONS,
  type CertificateReason,
  certificateWords,
} from "@/lib/credentials/certificate-reasons";

const onError = ({ error }: { error: { serverError?: string } }) =>
  toast.error(error.serverError ?? "That did not work.");
const told = (done: string, mailed: boolean | undefined) =>
  mailed
    ? toast.success(`${done} The person has been told.`)
    : toast.warning(`${done} The email did not go out, so write to the person yourself.`);

export function TakeBackForm({ credentialId }: { credentialId: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<CertificateReason | null>(null);
  const [note, setNote] = useState("");
  const { execute, isPending } = useAction(revokeCertificate, {
    onSuccess: ({ data }) => told("Taken back.", data?.mailed),
    onError,
  });
  if (!open) {
    return (
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        Take it back for cheating
      </Button>
    );
  }
  return (
    <form
      className="space-y-3 rounded-2xl border border-border p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (reason) execute({ credentialId, reason, note });
      }}
    >
      <fieldset className="space-y-2">
        <legend className="mb-2 font-semibold">Why do you take it back?</legend>
        {CERTIFICATE_REASON_CODES.map((code) => (
          <label key={code} className="flex items-start gap-2">
            <input
              type="radio"
              name={`reason-${credentialId}`}
              className="mt-1"
              required
              checked={reason === code}
              onChange={() => setReason(code)}
            />
            <span>{CERTIFICATE_REASONS[code]}</span>
          </label>
        ))}
      </fieldset>
      <div className="space-y-1.5">
        <Label htmlFor={`note-${credentialId}`}>What did you find? Name nobody else.</Label>
        <Textarea
          id={`note-${credentialId}`}
          value={note}
          required
          minLength={CERTIFICATE_NOTE_MIN}
          maxLength={CERTIFICATE_NOTE_MAX}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      {reason && note.trim() ? (
        <p className="break-words">
          <span className="font-semibold">The person reads:</span> {certificateWords(reason, note.trim())}
        </p>
      ) : null}
      <p className="text-muted-foreground">
        The public page then says &quot;revoked&quot; and the date, and never why. A review no longer says &quot;passed&quot;.
        If a programme certificate rests on this work, it is a line of its own: take that back too if it should go.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" variant="destructive" disabled={!reason || isPending}>
          Take it back
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Leave it
        </Button>
      </div>
    </form>
  );
}

export function GiveBackButton({ credentialId }: { credentialId: string }) {
  const { execute, isPending } = useAction(restoreCertificate, {
    onSuccess: ({ data }) =>
      told(
        data?.refunded ? "Withdrawn. It stays revoked, because its purchase was refunded meanwhile." : "It is valid again.",
        data?.mailed,
      ),
    onError,
  });
  return (
    <Button size="sm" variant="outline" disabled={isPending} onClick={() => execute({ credentialId })}>
      Give it back
    </Button>
  );
}
