import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { readStopLink } from "@/lib/enterprise/invitation-links";

export const metadata = { title: "Reminder emails", robots: { index: false } };

/**
 * From the link in a reminder, without signing in. Opening it changes nothing, because mail programs
 * and link scanners open links; the button posts. It is a plain form, so it works without scripts.
 * Nothing on the page depends on whether the address has an account.
 */
export default async function StopRemindersPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const valid = readStopLink(token) !== null;
  return (
    <Card className="border-border rounded-3xl border ring-0 [--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle className="font-display text-2xl font-medium tracking-tight">
          {valid ? "Stop these reminders?" : "This link doesn't work"}
        </CardTitle>
        <CardDescription>
          {valid
            ? "This stops the reminders, and nothing else. This address gets no more of them about invitations from this college or company. The invitation stays open until it expires; if it isn't for you, you can ignore it. If they invite this address again, it gets that one email and no reminders."
            : "Copy the whole link from the email and try again."}
        </CardDescription>
      </CardHeader>
      {valid ? (
        <CardContent>
          <form method="post" action="/api/invitation-reminders">
            <input type="hidden" name="token" value={token} />
            <Button type="submit" className="w-full rounded-full">
              Stop reminders
            </Button>
          </form>
        </CardContent>
      ) : null}
    </Card>
  );
}
