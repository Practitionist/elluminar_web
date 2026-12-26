"use client";

import { toast } from "sonner";

import { Button } from "@/components/ui/button";

/** New backup codes, on screen this once. */
export function BackupCodes({ codes, home }: { codes: string[]; home: string }) {
  const text = codes.join("\n");

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Backup codes copied");
    } catch {
      toast.error("Could not copy. Select the codes and copy them yourself.");
    }
  }

  /** Made on click: a link holding the codes would put them in a session recording. */
  function download() {
    const url = URL.createObjectURL(new Blob([`${text}\n`], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "elluminar-backup-codes.txt";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="space-y-4">
      <p className="text-sm">
        Save these backup codes somewhere safe, away from your phone. Each one signs you in once if
        you lose the phone. They are not shown again.
      </p>
      <ul className="bg-muted grid grid-cols-2 gap-2 rounded-2xl p-4 text-center font-mono text-sm">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" variant="outline" className="rounded-full" onClick={copy}>
          Copy
        </Button>
        <Button type="button" variant="outline" className="rounded-full" onClick={download}>
          Download
        </Button>
      </div>
      {/* A full load on purpose: it clears the codes from memory and reads the new session. */}
      <Button
        type="button"
        className="w-full rounded-full"
        onClick={() => window.location.assign(home)}
      >
        I have saved them
      </Button>
    </div>
  );
}
