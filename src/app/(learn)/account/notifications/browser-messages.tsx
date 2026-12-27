"use client";

import { useAction } from "next-safe-action/hooks";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { toast } from "sonner";

import { allowBrowserMessages, endBrowserMessages } from "@/actions/notifications";
import { Button } from "@/components/ui/button";

import { showActionError } from "../action-error";

type Browser = { id: string; label: string; since: string; isCurrent: boolean };
type Ability = "can" | "blocked" | "iphone" | "cannot";

function abilityHere(): Ability {
  if ("serviceWorker" in navigator && "PushManager" in window && "Notification" in window) {
    return Notification.permission === "denied" ? "blocked" : "can";
  }
  const isApplePhone =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    // An iPad says that it is a Mac.
    (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);
  return isApplePhone ? "iphone" : "cannot";
}
const never = () => () => {};

const NOT_HERE: Record<Exclude<Ability, "can">, string> = {
  blocked:
    "This browser blocks our messages, because somebody said no before. Allow them in the browser's settings for this site, then reload the page.",
  iphone:
    "On an iPhone or iPad this works only from the home screen, with iOS 16.4 or later. In Safari press Share, then “Add to Home Screen”. Open the site from there, sign in and come back to this page.",
  cannot: "This browser can't show messages.",
};

/** What this browser has allowed, or nothing. */
const subscriptionHere = async () =>
  (await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription()) ?? null;

export function BrowserMessages({ publicKey, browsers }: { publicKey: string; browsers: Browser[] }) {
  const router = useRouter();
  // Known in the browser only, so the server draws nothing here.
  const ability = useSyncExternalStore(never, abilityHere, () => null);
  const [busy, setBusy] = useState(false);
  const allow = useAction(allowBrowserMessages);
  const end = useAction(endBrowserMessages, {
    onSuccess: () => {
      toast.success("This device gets no more messages.");
      router.refresh();
    },
    onError: showActionError,
  });

  /** Only ever after a press on our own button: the browser then asks its own question. */
  async function allowHere() {
    setBusy(true);
    try {
      if ((await Notification.requestPermission()) !== "granted") {
        toast.error("The browser did not allow it, so nothing changes.");
        return;
      }
      await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      const { pushManager } = await navigator.serviceWorker.ready;
      // One from before may belong to somebody else who used this browser.
      await (await pushManager.getSubscription())?.unsubscribe();
      const subscription = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
      const { endpoint = "", keys = {} } = subscription.toJSON();
      const saved = await allow.executeAsync({ endpoint, p256dh: keys.p256dh ?? "", auth: keys.auth ?? "" });
      if (!saved?.data?.ok) {
        await subscription.unsubscribe();
        toast.error(saved?.serverError ?? "This browser's messages are not supported.");
        return;
      }
      toast.success("This device gets messages now.");
      router.refresh();
    } catch {
      toast.error("It didn't work in this browser. Try again later.");
    } finally {
      setBusy(false);
    }
  }

  async function endThe(browser: Browser) {
    const ended = await end.executeAsync({ id: browser.id });
    if (ended?.data?.ok && browser.isCurrent) await (await subscriptionHere().catch(() => null))?.unsubscribe();
  }

  return (
    <div className="space-y-4">
      {browsers.length > 0 ? (
        <ul className="divide-y divide-border">
          {browsers.map((browser) => (
            <li key={browser.id} className="flex items-center justify-between gap-3 py-3">
              <div>
                <div className="text-sm font-bold">{browser.label}</div>
                <div className="text-xs text-muted-foreground">
                  {browser.isCurrent ? "This device, since " : "Since "}
                  {browser.since}
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="rounded-full"
                disabled={end.isPending}
                onClick={() => endThe(browser)}
              >
                End
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {ability === null || browsers.some((b) => b.isCurrent) ? null : ability === "can" ? (
        <Button className="rounded-full" disabled={busy} onClick={allowHere}>
          Allow messages on this device
        </Button>
      ) : (
        <p className="text-sm text-muted-foreground">{NOT_HERE[ability]}</p>
      )}
    </div>
  );
}
