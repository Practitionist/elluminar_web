import Link from "next/link";

import { loadPersonOrganizations } from "@/lib/consent/organization-records";

/** Asks people to read what their college or company can see, when they have not read the current text. */
export async function OrganizationNoticePrompt({ userId }: { userId: string }) {
  const unread = (await loadPersonOrganizations(userId)).filter((o) => !o.left && !o.upToDate);
  if (unread.length === 0) return null;
  return (
    <div className="border-border bg-card rounded-2xl border px-4 py-3 text-sm">
      Please read what {unread.map((o) => o.displayName).join(" and ")} can see about your learning.
      Your access stays as it is.{" "}
      <Link href="/account/organisations" className="text-primary font-bold hover:underline">
        Read it
      </Link>
    </div>
  );
}
