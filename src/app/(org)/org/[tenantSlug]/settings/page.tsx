import { BillingDetailsForm } from "@/components/billing/billing-details-form";
import { DetailsList } from "@/components/billing/details-list";
import { hasOrgRole } from "@/lib/auth/roles";
import { requireOrgTenant } from "@/lib/auth/session";
import { billingDetailsOf } from "@/lib/commerce/billing-details";
import { GST_STATES } from "@/lib/validation/gst";

export const metadata = { title: "Organisation settings" };

export default async function OrgSettingsPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const { tenantSlug } = await params;
  const { tenant, membership } = await requireOrgTenant(tenantSlug, ["ORG_OWNER", "ORG_ADMIN"]);
  const details = billingDetailsOf(tenant);
  // No membership here means platform staff.
  const mayEdit = !membership || hasOrgRole(membership.role, ["ORG_OWNER"]);

  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">Settings</h1>
      <section className="space-y-4 rounded-2xl border border-border bg-card p-5">
        <div>
          <h2 className="text-base font-extrabold">Billing details</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Who our proforma invoices and invoices are made out to, and where we email them.
            {mayEdit ? "" : " Only an owner can change them."}
          </p>
        </div>
        {mayEdit ? (
          <BillingDetailsForm tenantSlug={tenantSlug} details={details} />
        ) : (
          <DetailsList
            rows={[
              ["Legal name", details.legalName],
              ["Billing address", details.billingAddress],
              ["State", details.stateCode && (GST_STATES[details.stateCode] ?? details.stateCode)],
              ["GSTIN", details.gstin],
              ["Billing contact", details.billingEmail],
            ]}
          />
        )}
      </section>
    </div>
  );
}
