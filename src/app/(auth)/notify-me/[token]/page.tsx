import Link from "next/link";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { answersFor, UNCONFIRMED_DAYS } from "@/lib/interests/entries";

export const metadata = { title: "Notify me", robots: { index: false } };

function Items({ items, ids }: { items: Array<{ id: string; name: string }>; ids?: boolean }) {
  return (
    <ul className="list-disc space-y-1 pl-5 text-sm">
      {items.map(({ id, name }) => (
        <li key={id} className="break-words">
          {ids ? <input type="hidden" name="entry" value={id} /> : null}
          {name}
        </li>
      ))}
    </ul>
  );
}

/**
 * From the email that asks a typed address, without signing in. Opening it changes nothing, because mail programs and link
 * scanners open links; the button posts, and comes back here. So what the page says is always what is stored. It is a plain
 * form, so it works without scripts. Nothing on it depends on whether the address has an account.
 */
export default async function ConfirmInterestPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const answers = await answersFor(token);
  const { open = [], waiting = [] } = answers ?? {};
  const [title, text] = !answers
    ? ["This link doesn't work", `It works for ${UNCONFIRMED_DAYS} days. You can press “Notify me” on the page again.`]
    : open.length > 0
      ? [
          "Do you want this email?",
          "You get one email for each of these when it opens or a seat is free, and nothing else. It is not a newsletter. After that email, or after 12 months, we delete the entry.",
        ]
      : waiting.length > 0
        ? ["We will tell you", "You get one email for each of these when you can get it. You can close this page."]
        : ["Nothing is waiting", "We have no request of this address. You don't have to do anything."];
  return (
    <Card className="border-border rounded-3xl border ring-0 [--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle className="font-display text-2xl font-medium tracking-tight">{title}</CardTitle>
        <CardDescription>{text}</CardDescription>
      </CardHeader>
      {answers && open.length + waiting.length > 0 ? (
        <CardContent className="space-y-4">
          {open.length > 0 ? (
            <form method="post" action="/api/notify-me/confirm" className="space-y-4">
              <input type="hidden" name="token" value={token} />
              <Items items={open} ids />
              <Button type="submit" className="w-full rounded-full">
                Yes, write to me
              </Button>
            </form>
          ) : null}
          {waiting.length > 0 ? (
            <>
              {open.length > 0 ? <p className="text-sm font-bold">You said yes to these:</p> : null}
              <Items items={waiting} />
            </>
          ) : null}
          <p className="text-sm text-muted-foreground">
            You can{" "}
            <Link href={`/notify-me/stop/${answers.stopToken}`} className="underline underline-offset-4">
              take back one or all of them
            </Link>{" "}
            at any time. The link is also at the end of our emails.
          </p>
        </CardContent>
      ) : null}
    </Card>
  );
}
