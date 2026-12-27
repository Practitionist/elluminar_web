import Link from "next/link";

import { requireUser } from "@/lib/auth/session";
import { getAccessibleSurfaces } from "@/lib/nav/surfaces";
import { loadChoices } from "@/lib/notices/choices";
import { NOTICE_KINDS } from "@/lib/notices/kinds";

import { AccountSection } from "../section";
import { ChoiceSwitch } from "./choice-switch";

export const metadata = { title: "Notifications and email" };

const WAYS = { APP: "On this site", EMAIL: "Email" } as const;

export default async function NoticeChoicesPage() {
  const session = await requireUser("/account/notifications");
  const [choices, surfaces] = await Promise.all([
    loadChoices(session.user.id),
    getAccessibleSurfaces(session),
  ]);
  const shown = choices.flatMap((choice) => {
    const { label, why, area } = { why: undefined, area: undefined, ...NOTICE_KINDS[choice.kind] };
    return !area || surfaces.some((s) => s.href.split("/")[1] === area) ? [{ ...choice, label, why }] : [];
  });
  return (
    <AccountSection
      title="Notifications and email"
      description="Choose what we tell you about, and how. A change counts at once, also for an email that is waiting to go out."
    >
      <ul className="divide-y divide-border">
        {shown.map(({ kind, label, why, ways }) => (
          <li key={kind} className="space-y-2 py-4">
            <div>
              <div className="text-sm font-bold">{label}</div>
              {why ? <p className="text-xs text-muted-foreground">{why}</p> : null}
            </div>
            <div className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
              {ways.map(({ channel, rule, on }) => (
                <div key={channel} className="flex items-center gap-2">
                  <span>{WAYS[channel]}</span>
                  {rule === "choice" ? (
                    <ChoiceSwitch
                      kind={kind}
                      channel={channel}
                      initial={on}
                      label={`${label}: ${WAYS[channel].toLowerCase()}`}
                    />
                  ) : rule === "consent" ? (
                    <span className="text-muted-foreground">
                      {on ? (
                        <>
                          on, because you agreed.{" "}
                          <Link
                            href="/account/consent"
                            className="font-semibold text-primary hover:underline"
                          >
                            Take it back
                          </Link>
                        </>
                      ) : (
                        "off. We send none unless you agree first."
                      )}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">always</span>
                  )}
                </div>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </AccountSection>
  );
}
