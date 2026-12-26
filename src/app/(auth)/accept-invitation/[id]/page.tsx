"use client";

import { useAction } from "next-safe-action/hooks";
import { useParams, useRouter } from "next/navigation";
import { toast } from "sonner";

import { acceptInvitation } from "@/actions/tenant";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useSession } from "@/lib/auth/client";

export default function AcceptInvitationPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { data: session, isPending } = useSession();
  const { execute, isPending: loading } = useAction(acceptInvitation, {
    onSuccess: ({ data }) => {
      toast.success("Welcome aboard!");
      router.push(data?.destination ?? "/studio");
    },
    onError: ({ error }) => toast.error(error.serverError ?? "Could not accept invitation"),
  });

  function onAccept() {
    execute({ token: id });
  }

  if (!isPending && !session) {
    router.push(`/sign-in?next=${encodeURIComponent(`/accept-invitation/${id}`)}`);
    return null;
  }

  return (
    <Card className="rounded-3xl border border-border ring-0 [--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle className="font-display text-2xl font-medium tracking-tight">
          Join organization
        </CardTitle>
        <CardDescription>
          You&apos;ve been invited to collaborate. Accept to join the team.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex gap-3">
        <Button
          onClick={onAccept}
          disabled={loading || isPending}
          className="flex-1 rounded-full"
        >
          {loading ? "Joining…" : "Accept invitation"}
        </Button>
        <Button
          variant="outline"
          onClick={() => router.push("/")}
          className="flex-1 rounded-full"
        >
          Decline
        </Button>
      </CardContent>
    </Card>
  );
}
