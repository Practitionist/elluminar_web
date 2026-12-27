import Link from "next/link";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata = { title: "Emails stopped", robots: { index: false } };

export default function EmailsStoppedPage() {
  return (
    <Card className="border-border rounded-3xl border ring-0 [--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle className="font-display text-2xl font-medium tracking-tight">
          You get no more of these emails
        </CardTitle>
        <CardDescription>
          We stopped this kind of email, and nothing else. After a daily summary, single emails come again. You can close
          this page.
        </CardDescription>
      </CardHeader>
      <CardContent className="text-sm">
        <Link href="/account/notifications" className="font-semibold text-primary hover:underline">
          See everything we send, or switch it on again
        </Link>{" "}
        (you need to sign in).
      </CardContent>
    </Card>
  );
}
