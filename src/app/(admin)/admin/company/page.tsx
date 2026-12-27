import { requirePlatformAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";

import { PublicDetailsSections } from "./public-details-sections";

export const metadata = { title: "Company details" };

export default async function AdminCompanyPage() {
  await requirePlatformAdmin();
  const settings = await db.platformSettings.findUnique({ where: { id: 1 } });

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
          Company details
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Shown to everyone on the contact page, in the footer and on the legal pages. The legal name,
          address, CIN, website, support email and mobile number are also printed on every new
          invoice; invoices already issued keep what they say.
        </p>
      </div>
      <PublicDetailsSections settings={settings} />
    </div>
  );
}
