import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { NOTICE_KINDS, ruleOf } from "@/lib/notices/kinds";
import { readStopToken } from "@/lib/notices/stop-links";

export const metadata = { title: "Stop emails", robots: { index: false } };

/**
 * From the link in an email, without signing in. Opening it changes nothing, because mail programs and link scanners open
 * links; the button posts. It is a plain form, so it works without scripts. The page says nothing about the person.
 */
export default async function UnsubscribePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const kind = readStopToken(token)?.kind;
  return (
    <Card className="border-border rounded-3xl border ring-0 [--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle className="font-display text-2xl font-medium tracking-tight">
          {!kind ? "This link doesn't work" : kind === "daily-summary" ? "End the daily summary?" : "Stop these emails?"}
        </CardTitle>
        <CardDescription>
          {kind === "daily-summary" ? (
            "You then get single emails again, as before. To stop some of them, sign in and choose on the next page."
          ) : kind ? (
            <>
              This stops one kind of email: “{NOTICE_KINDS[kind].label}”. All other emails still arrive.
              {ruleOf(kind, "APP") === "always" ? " You still get these notices on our site." : ""}
            </>
          ) : (
            "Copy the whole link from the email and try again."
          )}
        </CardDescription>
      </CardHeader>
      {kind ? (
        <CardContent>
          <form method="post" action="/api/unsubscribe">
            <input type="hidden" name="token" value={token} />
            <Button type="submit" className="w-full rounded-full">
              {kind === "daily-summary" ? "End the daily summary" : "Stop these emails"}
            </Button>
          </form>
        </CardContent>
      ) : null}
    </Card>
  );
}
