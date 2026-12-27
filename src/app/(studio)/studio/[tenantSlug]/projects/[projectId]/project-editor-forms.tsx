"use client";

import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import {
  setProjectPrice,
  submitProjectForReview,
  updateProjectBasics,
} from "@/actions/projects";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

export function ProjectEditorForms({
  tenantSlug,
  projectId,
  status,
  blockedPrices,
  gaps,
  defaults,
}: {
  tenantSlug: string;
  projectId: string;
  status: string;
  /** Saved prices nobody can buy at, by the name of their field. */
  blockedPrices: string[];
  /** What is missing before the project can be sent for approval. */
  gaps: string[];
  defaults: {
    title: string;
    summary: string;
    brief: string;
    techStack: string;
    visibility: string;
    baseRupees: number | null;
    seniorRupees: number | null;
    principalRupees: number | null;
  };
}) {
  const [visibility, setVisibility] = useState(defaults.visibility);

  const basics = useAction(updateProjectBasics, {
    onSuccess: () => toast.success("Saved"),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  const price = useAction(setProjectPrice, {
    onSuccess: () => toast.success("Price saved"),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });
  const submit = useAction(submitProjectForReview, {
    onSuccess: () => toast.success("Sent for approval"),
    onError: ({ error }) => toast.error(error.serverError ?? "Failed"),
  });

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-border bg-card p-6">
        <div className="flex items-center justify-between gap-3">
          <div className="text-base font-extrabold">Basics</div>
          {status === "DRAFT" && (
            <Button
              size="sm"
              className="rounded-full"
              disabled={submit.isPending || gaps.length > 0}
              onClick={() => submit.execute({ tenantSlug, projectId })}
            >
              {submit.isPending ? "Submitting…" : "Send for approval"}
            </Button>
          )}
        </div>
        {status === "DRAFT" && gaps.length > 0 ? (
          <div className="mt-3 text-sm">
            <p className="font-semibold">Before you can send this project for approval:</p>
            <ul className="mt-1 list-disc space-y-1 pl-5">
              {gaps.map((gap) => (
                <li key={gap}>{gap}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            basics.execute({
              tenantSlug,
              projectId,
              title: String(form.get("title")),
              summary: String(form.get("summary")),
              brief: String(form.get("brief")),
              techStack: String(form.get("techStack") || "")
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean),
              visibility: visibility as never,
            });
          }}
          className="mt-4 space-y-4"
        >
          <div className="space-y-2">
            <Label htmlFor="title">Title</Label>
            <Input id="title" name="title" defaultValue={defaults.title} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="summary">Summary</Label>
            <Textarea id="summary" name="summary" rows={2} defaultValue={defaults.summary} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="brief">Brief</Label>
            <Textarea id="brief" name="brief" rows={8} defaultValue={defaults.brief} required />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="techStack">Tech stack</Label>
              <Input id="techStack" name="techStack" defaultValue={defaults.techStack} />
            </div>
            <div className="space-y-2">
              <Label>Visibility</Label>
              <Select value={visibility} onValueChange={(v) => setVisibility(v ?? "MARKETPLACE")}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="MARKETPLACE">Catalogue + storefront</SelectItem>
                  <SelectItem value="STUDIO_PAGE_ONLY">Storefront only</SelectItem>
                  <SelectItem value="PRIVATE">Private</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <Button type="submit" disabled={basics.isPending} className="rounded-full">
            {basics.isPending ? "Saving…" : "Save basics"}
          </Button>
        </form>
      </div>

      <div className="rounded-2xl border border-border bg-card p-6">
        <div className="text-base font-extrabold">Pricing (INR)</div>
        <p className="mt-1 text-sm text-muted-foreground">
          Each price has to cover the mentor reviews that come with the project, after any tax and
          discount. A coupon that takes it lower can&apos;t be used on it.
        </p>
        {blockedPrices.length > 0 ? (
          <p className="mt-2 text-sm font-semibold text-destructive">
            Nobody can buy at these prices at the moment: {blockedPrices.join(", ")}. Set a higher
            price.
          </p>
        ) : null}
        {price.result.serverError ? (
          <p role="alert" className="mt-2 text-sm font-semibold text-destructive">
            {price.result.serverError}
          </p>
        ) : null}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const base = Number(form.get("base") || 0);
            price.execute({ tenantSlug, projectId, amountRupees: base });
            const senior = form.get("senior") ? Number(form.get("senior")) : null;
            const principal = form.get("principal") ? Number(form.get("principal")) : null;
            if (senior != null)
              price.execute({ tenantSlug, projectId, amountRupees: senior, mentorLevel: "SENIOR" });
            if (principal != null)
              price.execute({ tenantSlug, projectId, amountRupees: principal, mentorLevel: "PRINCIPAL" });
          }}
          className="mt-4 grid gap-4 sm:grid-cols-3"
        >
          <div className="space-y-2">
            <Label htmlFor="base">Base (associate mentor)</Label>
            <Input id="base" name="base" type="number" min={0} defaultValue={defaults.baseRupees ?? ""} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="senior">Senior mentor</Label>
            <Input id="senior" name="senior" type="number" min={0} defaultValue={defaults.seniorRupees ?? ""} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="principal">Principal mentor</Label>
            <Input id="principal" name="principal" type="number" min={0} defaultValue={defaults.principalRupees ?? ""} />
          </div>
          <div className="sm:col-span-3">
            <Button type="submit" disabled={price.isPending} className="rounded-full">
              {price.isPending ? "Saving…" : "Save prices"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
