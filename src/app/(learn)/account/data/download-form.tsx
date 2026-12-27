"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { downloadMyData } from "@/actions/privacy";
import { Button } from "@/components/ui/button";

import { showActionError } from "../action-error";
import { PasswordField, passwordOf } from "./password-field";

/** Hands the text to the browser as a file. The address exists only in this tab and is given back at once. */
function save({ filename, text }: { filename: string; text: string }) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function DownloadForm({ needsPassword }: { needsPassword: boolean }) {
  const router = useRouter();
  const download = useAction(downloadMyData, {
    onSuccess: ({ data }) => {
      if (!data) return;
      save(data);
      toast.success("Your copy is in your downloads.");
      router.refresh();
    },
    onError: showActionError,
  });
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        download.execute({ password: passwordOf(e.currentTarget) });
      }}
    >
      {needsPassword ? <PasswordField id="download-password" /> : null}
      <Button type="submit" variant="outline" className="rounded-full" disabled={download.isPending}>
        {download.isPending ? "Making your copy…" : "Download my data"}
      </Button>
    </form>
  );
}
