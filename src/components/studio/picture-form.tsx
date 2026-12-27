"use client";

import { useAction } from "next-safe-action/hooks";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { removePicture, requestPictureUpload, savePicture } from "@/actions/pictures";
import { showActionError } from "@/app/(learn)/account/action-error";
import { GradientThumb } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  MAX_PICTURE_ALT,
  MAX_PICTURE_BYTES,
  mimeForFilename,
  PICTURE_MIME_ALLOWLIST,
} from "@/lib/learning/uploads";
import type { Picture } from "@/lib/ui/picture";

/** `not-approved`: staff have not approved the studio yet. `off`: no storage is set up. */
export type PictureUpload = "yes" | "not-approved" | "off";

type Props = {
  tenantSlug: string;
  itemType: "COURSE" | "PROJECT";
  itemId: string;
  /** For the pattern that stands in, the same as on the card. */
  slug: string;
  picture: Picture | null;
  canUpload: PictureUpload;
};

/** The picture of a course or a project. It is on the page and in the catalogue as soon as it is saved. */
export function PictureForm({ tenantSlug, itemType, itemId, slug, picture, canUpload }: Props) {
  const item = { tenantSlug, itemType, itemId };
  const input = useRef<HTMLInputElement>(null);
  const [alt, setAlt] = useState(picture?.alt ?? "");
  const [chosen, setChosen] = useState<{ file: File; mime: string; url: string } | null>(null);
  const [sending, setSending] = useState(false);
  useEffect(() => () => void (chosen && URL.revokeObjectURL(chosen.url)), [chosen]);

  const save = useAction(savePicture, {
    onSuccess: () => {
      setChosen(null);
      toast.success("Picture saved");
    },
    onError: showActionError,
  });
  const remove = useAction(removePicture, {
    onSuccess: () => {
      setChosen(null);
      setAlt("");
      toast.success("Picture removed");
    },
    onError: showActionError,
  });
  const busy = sending || save.isPending || remove.isPending;

  function choose(file: File) {
    const mime = mimeForFilename(file.name, file.type);
    if (!(PICTURE_MIME_ALLOWLIST as readonly string[]).includes(mime)) {
      toast.error("Choose a JPG or PNG picture.");
    } else if (file.size > MAX_PICTURE_BYTES) {
      toast.error("The picture must be 2 MB or smaller.");
    } else {
      setChosen({ file, mime, url: URL.createObjectURL(file) });
    }
  }

  async function submit() {
    if (!chosen) {
      save.execute({ ...item, alt });
      return;
    }
    setSending(true);
    try {
      const { file, mime } = chosen;
      const upload = await requestPictureUpload({
        ...item,
        filename: file.name,
        mime: mime as (typeof PICTURE_MIME_ALLOWLIST)[number],
        sizeBytes: file.size,
      });
      if (!upload?.data) throw new Error(upload?.serverError);
      const sent = await fetch(upload.data.uploadUrl, {
        method: "PUT",
        // The stored type must equal the one just announced.
        headers: { "Content-Type": mime },
        body: file,
      });
      if (!sent.ok) throw new Error();
      save.execute({ ...item, assetId: upload.data.assetId, alt });
    } catch (err) {
      toast.error((err instanceof Error && err.message) || "The upload failed. Try again.");
    } finally {
      setSending(false);
    }
  }

  const shown = chosen ? { url: chosen.url, alt } : picture;
  return (
    <div className="rounded-2xl border border-border bg-card p-6">
      <h2 className="text-base font-extrabold">Picture</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Shown on its page, in the catalogue and with a shared link. Wide pictures work best, for example 1280 by
        720. Use only a picture you may use.
      </p>
      <form
        className="mt-4 grid gap-5 md:grid-cols-[240px_1fr]"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <GradientThumb
          keyer={slug}
          picture={shown}
          variant={itemType === "PROJECT" ? "dark" : "light"}
          className="aspect-video self-start rounded-xl"
        />
        <div className="space-y-4">
          <input
            ref={input}
            type="file"
            accept={PICTURE_MIME_ALLOWLIST.join(",")}
            aria-label="Picture file"
            tabIndex={-1}
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) choose(file);
            }}
          />
          {canUpload === "yes" ? (
            <div className="space-y-1">
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => input.current?.click()}>
                {shown ? "Choose another picture" : "Choose a picture"}
              </Button>
              <p className="text-xs text-muted-foreground">JPG or PNG, up to 2 MB.</p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {canUpload === "off"
                ? "Pictures can't be uploaded at the moment."
                : "You can add a picture as soon as our staff have approved your studio."}
            </p>
          )}
          {shown ? (
            <>
              <div className="space-y-2">
                <Label htmlFor="picture-alt">What the picture shows</Label>
                <Input
                  id="picture-alt"
                  value={alt}
                  maxLength={MAX_PICTURE_ALT}
                  required
                  aria-describedby="picture-alt-help"
                  onChange={(e) => setAlt(e.target.value)}
                />
                <p id="picture-alt-help" className="text-xs text-muted-foreground">
                  A few words for people who can&apos;t see it, such as “Three servers passing messages”.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={busy} className="rounded-full">
                  {sending || save.isPending ? "Saving…" : "Save picture"}
                </Button>
                {chosen ? (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      setChosen(null);
                      setAlt(picture?.alt ?? "");
                    }}
                  >
                    Cancel
                  </Button>
                ) : (
                  <Button type="button" variant="ghost" disabled={busy} onClick={() => remove.execute(item)}>
                    Remove picture
                  </Button>
                )}
              </div>
            </>
          ) : null}
        </div>
      </form>
    </div>
  );
}
