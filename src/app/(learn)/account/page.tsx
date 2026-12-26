import { requireUser } from "@/lib/auth/session";

import { ProfileForm } from "./profile-form";
import { AccountSection } from "./section";

export const metadata = { title: "Your profile" };

export default async function ProfilePage() {
  const { user } = await requireUser("/account");
  return (
    <AccountSection title="Profile">
      <ProfileForm name={user.name} phone={(user as { phone?: string | null }).phone ?? ""} />
    </AccountSection>
  );
}
