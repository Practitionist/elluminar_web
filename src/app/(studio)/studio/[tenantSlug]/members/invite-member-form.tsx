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
import type { InvitableRole } from "@/lib/auth/permissions";
import { ORGANIZATION_ROLE_LABEL } from "@/lib/auth/roles";

export function InviteMemberForm({
  tenantSlug,
  roles,
}: {
  tenantSlug: string;
  /** What this person may invite someone as (`invitableRoles`); the action checks again. */
  roles: InvitableRole[];
}) {
  // The closed box shows the chosen item's label only when the list is given to `Select` as well.
  const items = roles.map((value) => {
    const label = ORGANIZATION_ROLE_LABEL[value];
    return { value, label: label[0].toUpperCase() + label.slice(1) };
  });
  const router = useRouter();
  const [role, setRole] = useState<InvitableRole>("ORG_INSTRUCTOR");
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
      <Input name="email" type="email" placeholder="colleague@studio.dev" required className="flex-1" />
      <Select
        items={items}
        value={role}
        onValueChange={(v) => setRole(roles.find((r) => r === v) ?? "ORG_INSTRUCTOR")}
      >
        <SelectTrigger className="w-36">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map(({ value, label }) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button type="submit" disabled={pending} className="rounded-full">
        {pending ? "Sending…" : "Invite"}
      </Button>
    </form>
  );
}
