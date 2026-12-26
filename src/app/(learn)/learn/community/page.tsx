import Link from "next/link";

import { requireUser } from "@/lib/auth/session";

export const metadata = { title: "Community" };

export default async function CommunityPage() {
  await requireUser("/learn/community");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
          Community
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Ask questions and help others in your course discussions.
        </p>
      </div>
      <div className="rounded-2xl border border-border bg-card p-5 text-sm text-muted-foreground">
        Each course has its own discussion board — open one of{" "}
        <Link href="/learn" className="font-bold text-primary hover:underline">
          your courses
        </Link>{" "}
        to join in.
      </div>
    </div>
  );
}
