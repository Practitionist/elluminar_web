import { requireOrgTenant } from "@/lib/auth/session";

export const metadata = { title: "Organization settings" };

export default async function OrgSettingsPage({
  params,
}: {
  params: Promise<{ tenantSlug: string }>;
}) {
  const { tenantSlug } = await params;
  await requireOrgTenant(tenantSlug, ["OWNER", "ADMIN"]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
          Settings
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Nothing to configure here yet.
        </p>
      </div>
    </div>
  );
}
