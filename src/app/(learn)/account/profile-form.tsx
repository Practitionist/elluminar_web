"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { updateProfile } from "@/actions/account";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { showActionError } from "./action-error";

export function ProfileForm({ name, phone }: { name: string; phone: string }) {
  const router = useRouter();
  const save = useAction(updateProfile, {
    onSuccess: () => {
      toast.success("Saved.");
      router.refresh();
    },
    onError: showActionError,
  });
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        save.execute({ name: String(form.get("name")), phone: String(form.get("phone")) });
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="name">Name</Label>
        <Input id="name" name="name" defaultValue={name} required autoComplete="name" />
      </div>
      <div className="space-y-2">
        <Label htmlFor="phone">Phone number (optional)</Label>
        <Input id="phone" name="phone" type="tel" defaultValue={phone} autoComplete="tel" />
        <p className="text-xs text-muted-foreground">Used to fill in the payment form at checkout.</p>
      </div>
      <Button type="submit" className="rounded-full" disabled={save.isPending}>
        {save.isPending ? "Saving…" : "Save"}
      </Button>
    </form>
  );
}
