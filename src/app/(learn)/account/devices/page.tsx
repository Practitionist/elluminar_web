import { listDevices } from "@/lib/auth/account";
import { requireUser } from "@/lib/auth/session";
import { formatIstDate } from "@/lib/ist";

import { AccountSection } from "../section";
import { SignOutDeviceButton, SignOutOthersButton } from "./device-buttons";

export const metadata = { title: "Devices" };

export default async function DevicesPage() {
  const { user, session } = await requireUser("/account/devices");
  const devices = await listDevices(user.id, session.id);
  return (
    <AccountSection
      title="Devices"
      description="Where you are signed in. The date is updated about once a day."
    >
      <ul className="divide-y divide-border">
        {devices.map((device) => (
          <li key={device.id} className="flex items-center justify-between gap-3 py-3">
            <div>
              <div className="text-sm font-bold">{device.label}</div>
              <div className="text-xs text-muted-foreground">
                {device.isCurrent
                  ? "This device"
                  : `Last active ${formatIstDate(device.lastSeenAt)}`}
              </div>
            </div>
            {!device.isCurrent && <SignOutDeviceButton sessionId={device.id} />}
          </li>
        ))}
      </ul>
      {devices.some((d) => !d.isCurrent) && <SignOutOthersButton />}
    </AccountSection>
  );
}
