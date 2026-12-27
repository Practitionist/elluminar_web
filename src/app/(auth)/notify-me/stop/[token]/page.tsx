import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { stoppable } from "@/lib/interests/entries";

export const metadata = { title: "Notify me", robots: { index: false } };

/**
 * From the link in both emails of "Notify me": everything the person waits for, to take back one or all. As on the other pages
 * behind such a link, only the buttons act.
 */
export default async function StopInterestPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const entries = await stoppable(token);
  const [title, text] = !entries
    ? ["This link doesn't work", "Copy the whole link from the email and try again."]
    : entries.length === 0
      ? ["Nothing is waiting", "We have nothing to write to you about. You don't have to do anything."]
      : [
          "Take it back?",
          "We don't write to you about what you take back, and delete it within a few days. Until then we also ask this address nothing else.",
        ];
  return (
    <Card className="border-border rounded-3xl border ring-0 [--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle className="font-display text-2xl font-medium tracking-tight">{title}</CardTitle>
        <CardDescription>{text}</CardDescription>
      </CardHeader>
      {entries && entries.length > 0 ? (
        <CardContent>
          <form method="post" action="/api/notify-me/stop" className="space-y-4">
            <input type="hidden" name="token" value={token} />
            {entries.length > 1 ? (
              <ul className="space-y-2">
                {entries.map(({ id, name }) => (
                  <li key={id} className="flex items-center justify-between gap-3 text-sm">
                    <span className="min-w-0 break-words">{name}</span>
                    <Button type="submit" name="entry" value={id} variant="outline" size="sm" aria-label={`Take back ${name}`}>
                      Take back
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm break-words">{entries[0]!.name}</p>
            )}
            <Button type="submit" className="w-full rounded-full">
              {entries.length > 1 ? "Take all of them back" : "Take it back"}
            </Button>
          </form>
        </CardContent>
      ) : null}
    </Card>
  );
}
