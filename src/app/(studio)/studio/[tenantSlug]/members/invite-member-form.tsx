"use client";

import { useAction } from "next-safe-action/hooks";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { inviteMember } from "@/actions/tenant";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const INVITABLE_ROLES = ["ADMIN", "INSTRUCTOR", "MEMBER"] as const;
type InvitableRole = (typeof INVITABLE_ROLES)[number];

export function InviteMemberForm({ tenantSlug }: { tenantSlug: string }) {
  const router = useRouter();
  const [role, setRole] = useState<InvitableRole>("INSTRUCTOR");
  const { execute, isPending: pending } = useAction(inviteMember, {
    onSuccess: () => {
      toast.success("Invitation sent");
      router.refresh();
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Invite failed"),
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        execute({ tenantSlug, email: String(form.get("email")), role });
      }}
      className="flex gap-2"
    >
      <Input name="email" type="email" placeholder="colleague@school.dev" required className="flex-1" />
      <Select value={role} onValueChange={(v) => setRole(INVITABLE_ROLES.find((r) => r === v) ?? "INSTRUCTOR")}>
        <SelectTrigger className="w-36">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="ADMIN">Admin</SelectItem>
          <SelectItem value="INSTRUCTOR">Instructor</SelectItem>
          <SelectItem value="MEMBER">Member</SelectItem>
        </SelectContent>
      </Select>
      <Button type="submit" disabled={pending} className="rounded-full">
        {pending ? "Sending…" : "Invite"}
      </Button>
    </form>
  );
}
