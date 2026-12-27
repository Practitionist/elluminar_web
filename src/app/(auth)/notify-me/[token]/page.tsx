import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { openQuestions, UNCONFIRMED_DAYS } from "@/lib/interests/entries";

export const metadata = { title: "Notify me", robots: { index: false } };

/**
 * From the email that asks a typed address, without signing in. Opening it changes nothing, because mail programs and link
 * scanners open links; the button posts. It is a plain form, so it works without scripts. Nothing on it depends on whether the
 * address has an account.
 */
export default async function ConfirmInterestPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const open = await openQuestions(token);
  const [title, text] = !open
    ? ["This link doesn't work", `It works for ${UNCONFIRMED_DAYS} days. You can press “Notify me” on the page again.`]
    : open.length === 0
      ? ["Nothing to confirm", "You have answered this already. You don't have to do anything."]
      : [
          "Do you want this email?",
          "You get one email when it opens or a seat is free, and nothing else. It is not a newsletter. After that email, or after 12 months, we delete your address.",
        ];
  return (
    <Card className="border-border rounded-3xl border ring-0 [--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle className="font-display text-2xl font-medium tracking-tight">{title}</CardTitle>
        <CardDescription>{text}</CardDescription>
      </CardHeader>
      {open && open.length > 0 ? (
        <CardContent>
          <form method="post" action="/api/notify-me/confirm" className="space-y-4">
            <input type="hidden" name="token" value={token} />
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {open.map(({ id, name }) => (
                <li key={id} className="break-words">
                  <input type="hidden" name="entry" value={id} />
                  {name}
                </li>
              ))}
            </ul>
            <Button type="submit" className="w-full rounded-full">
              Yes, send me one email
            </Button>
          </form>
        </CardContent>
      ) : null}
    </Card>
  );
}
