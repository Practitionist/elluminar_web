import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { readInterestToken } from "@/lib/interests/links";

export const metadata = { title: "Notify me", robots: { index: false } };

/** From the link in both emails of "Notify me". As on the other pages behind such a link, only the button acts. */
export default async function StopInterestPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const valid = readInterestToken("stop", token) !== null;
  return (
    <Card className="border-border rounded-3xl border ring-0 [--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle className="font-display text-2xl font-medium tracking-tight">
          {valid ? "Take it back?" : "This link doesn't work"}
        </CardTitle>
        <CardDescription>
          {valid
            ? "We don't write to you about this any more, and delete the entry within a few days. Until then we also ask this address nothing else."
            : "Copy the whole link from the email and try again."}
        </CardDescription>
      </CardHeader>
      {valid ? (
        <CardContent>
          <form method="post" action="/api/notify-me/stop">
            <input type="hidden" name="token" value={token} />
            <Button type="submit" className="w-full rounded-full">
              Take it back
            </Button>
          </form>
        </CardContent>
      ) : null}
    </Card>
  );
}
