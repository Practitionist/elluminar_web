import Link from "next/link";

import { requireUser } from "@/lib/auth/session";
import { publicPushKey } from "@/lib/browser-messages/config";
import { allowedBrowsers } from "@/lib/browser-messages/devices";
import { formatIstDate } from "@/lib/ist";
import { getAccessibleSurfaces } from "@/lib/nav/surfaces";
import { loadChoices } from "@/lib/notices/choices";
import { NOTICE_KINDS } from "@/lib/notices/kinds";
import { zoneName } from "@/lib/notices/quiet-hours";
import { personFor } from "@/lib/notices/settings";

import { AccountSection } from "../section";
import { BrowserMessages } from "./browser-messages";
import { ChoiceSwitch } from "./choice-switch";
import { QuietHoursForm } from "./quiet-hours-form";

export const metadata = { title: "Notifications and email" };

const WAYS = { APP: "On this site", EMAIL: "Email", BROWSER: "In the browser" } as const;

export default async function NoticeChoicesPage() {
  const session = await requireUser("/account/notifications");
  const publicKey = publicPushKey();
  const [choices, surfaces, person, browsers] = await Promise.all([
    loadChoices(session.user.id),
    getAccessibleSurfaces(session),
    personFor(session.user.id),
    publicKey ? allowedBrowsers(session.user.id, session.session.id) : [],
  ]);
  const shown = choices.flatMap((choice) => {
    if (choice.kind === "daily-summary") return [];
    const { label, why, area } = { why: undefined, area: undefined, ...NOTICE_KINDS[choice.kind] };
    return !area || surfaces.some((s) => s.href.split("/")[1] === area) ? [{ ...choice, label, why }] : [];
  });
  return (
    <div className="space-y-6">
      <AccountSection
        title="When we write"
        description={`Times are those of ${zoneName(person.zone)}.`}
      >
        <QuietHoursForm initial={person.quiet} />
        <div className="flex items-start justify-between gap-4 border-t border-border pt-4">
          <div>
            <div className="text-sm font-bold">One email a day</div>
            <p className="text-xs text-muted-foreground">
              At 08:00, or when your quiet hours end, if that is later, you get one email with everything that could wait, instead of single emails. On a day without news you get
              none. Codes, receipts, and a class that starts soon still come at once. What you have read on this site is left out.
            </p>
          </div>
          <ChoiceSwitch
            kind="daily-summary"
            channel="EMAIL"
            initial={person.summary}
            label={NOTICE_KINDS["daily-summary"].label}
          />
        </div>
      </AccountSection>
      {publicKey ? (
        <AccountSection
          title="Messages in the browser"
          description="A short message on this device, also when the site is closed. It never says a mark, an amount or a name. They end when you sign out on the device."
        >
          <BrowserMessages
            publicKey={publicKey}
            browsers={browsers.map(({ since, ...browser }) => ({ ...browser, since: formatIstDate(since) }))}
          />
        </AccountSection>
      ) : null}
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
                    {rule === "choice" || rule === "opt-in" ? (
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
    </div>
  );
}
