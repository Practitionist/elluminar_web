"use client";

import Link from "next/link";
import { useAction } from "next-safe-action/hooks";
import { createContext, useContext, useEffect } from "react";

import { ownedOfProduct } from "@/actions/ownership";
import { Button } from "@/components/ui/button";
import { useSession } from "@/lib/auth/client";

const Owned = createContext<{ cohortId: string | null; href: string }[]>([]);

/** Asks once what a signed-in visitor has of this course or project. */
export function OwnedProvider({ productId, children }: { productId: string; children: React.ReactNode }) {
  const userId = useSession().data?.user.id;
  const { execute, result } = useAction(ownedOfProduct);
  useEffect(() => {
    if (userId) execute({ productId });
  }, [execute, userId, productId]);
  return <Owned.Provider value={(userId && result.data) || []}>{children}</Owned.Provider>;
}

/**
 * The buy button, or in its place the way to what the person already has. `go` names the button; without it, nothing
 * is shown in place of what can't be bought again.
 */
export function UnlessOwned({
  cohortId = null,
  go,
  size = "lg",
  children,
}: {
  cohortId?: string | null;
  go?: string;
  size?: "sm" | "lg";
  children: React.ReactNode;
}) {
  const owned = useContext(Owned).find((o) => o.cohortId === cohortId);
  if (!owned) return children;
  return go ? (
    <Button render={<Link href={owned.href} />} size={size}>
      {go}
    </Button>
  ) : null;
}
