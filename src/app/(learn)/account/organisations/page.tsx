import Link from "next/link";

import { OrganizationNotice } from "@/components/learning/organization-notice";
import { requireUser } from "@/lib/auth/session";
import { ORGANIZATION_NOTICE_KEY } from "@/lib/consent/organization-notice";
import { loadPersonOrganizations } from "@/lib/consent/organization-records";
import { formatIstDate } from "@/lib/ist";

import { AccountSection } from "../section";
import { ConfirmNoticeButton } from "./confirm-notice-button";

export const metadata = { title: "College or company" };

export default async function OrganisationsPage() {
  const { user } = await requireUser("/account/organisations");
  const organizations = await loadPersonOrganizations(user.id);

  return (
    <>
      <AccountSection
        title="Your college or company"
        description="Who can see part of your learning because they pay for it."
      >
        {organizations.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            You are not in any. If one invites you, you can read what it would see before you accept.
          </p>
        ) : (
          <ul className="divide-border divide-y">
            {organizations.map((o) => (
              <li key={o.id} className="space-y-2 py-3 text-sm">
                <div className="font-bold">
                  {o.displayName}
                  {o.left ? " (you are no longer in it)" : ""}
                </div>
                <p className="text-muted-foreground">
                  {o.left
                    ? "It can still download the record of what it paid for."
                    : o.upToDate && o.readAt
                      ? `You read what it can see on ${formatIstDate(o.readAt)}.`
                      : o.readAt
                        ? "The text below has changed since you read it."
                        : "Please read below what it can see."}
                </p>
                {!o.left && !o.upToDate ? (
                  <ConfirmNoticeButton organizationId={o.id} notice={ORGANIZATION_NOTICE_KEY} />
                ) : null}
                {!o.left ? (
                  <p className="text-muted-foreground">
                    To leave, ask {o.supportEmail ?? "its administrators"}, or write to us on
                    the{" "}
                    <Link
                      href="/complaints"
                      className="text-primary font-semibold hover:underline"
                    >
                      complaints page
                    </Link>
                    . What you have through it is under{" "}
                    <Link href="/learn/org" className="text-primary font-semibold hover:underline">
                      Org benefits
                    </Link>
                    .
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </AccountSection>
      <AccountSection
        title="What it can see"
        description={
          <>
            The same for every college and company. More in the{" "}
            <Link href="/privacy" className="text-primary font-semibold hover:underline">
              Privacy Policy
            </Link>
            .
          </>
        }
      >
        <OrganizationNotice />
      </AccountSection>
    </>
  );
}
