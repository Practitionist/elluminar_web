import { requireUser } from "@/lib/auth/session";
import { TWO_FACTOR_SETUP_PATH } from "@/lib/auth/two-factor";

import { AccountNav } from "./account-nav";

const ITEMS = [
  { href: "/account", label: "Profile" },
  { href: "/account/password", label: "Password" },
  { href: "/account/email", label: "Email" },
  { href: "/account/devices", label: "Devices" },
  { href: "/account/notifications", label: "Notifications" },
  { href: "/account/consent", label: "Consent" },
  { href: "/account/organisations", label: "College or company" },
  { href: "/account/data", label: "Your data" },
];

export default async function AccountLayout({ children }: { children: React.ReactNode }) {
  const { staff } = await requireUser("/account");
  const items = staff ? [...ITEMS, { href: TWO_FACTOR_SETUP_PATH, label: "Two-factor" }] : ITEMS;
  return (
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">Your account</h1>
      <AccountNav items={items} />
      {children}
    </div>
  );
}
