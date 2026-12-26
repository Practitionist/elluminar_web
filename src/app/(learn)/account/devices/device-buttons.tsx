"use client";

import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { toast } from "sonner";

import { signOutDevice, signOutOtherDevices } from "@/actions/account";
import { Button } from "@/components/ui/button";

import { showActionError } from "../action-error";

export function SignOutDeviceButton({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const signOut = useAction(signOutDevice, {
    onSuccess: () => {
      toast.success("Signed out that device.");
      router.refresh();
    },
    onError: showActionError,
  });
  return (
    <Button
      variant="outline"
      size="sm"
      className="rounded-full"
      disabled={signOut.isPending}
      onClick={() => signOut.execute({ sessionId })}
    >
      Sign out
    </Button>
  );
}

export function SignOutOthersButton() {
  const router = useRouter();
  const signOut = useAction(signOutOtherDevices, {
    onSuccess: () => {
      toast.success("Signed out your other devices.");
      router.refresh();
    },
    onError: showActionError,
  });
  return (
    <Button
      variant="destructive"
      className="rounded-full"
      disabled={signOut.isPending}
      onClick={() => signOut.execute()}
    >
      Sign out all other devices
    </Button>
  );
}
