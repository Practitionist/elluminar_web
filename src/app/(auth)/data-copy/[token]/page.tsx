import { redirect } from "next/navigation";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { readCopyLink } from "@/lib/privacy/copy-link";
import { COPY_LINK } from "@/lib/privacy/words";

export const metadata = { title: "Your data", robots: { index: false }, referrer: "no-referrer" as const };

/**
 * From the link in an email, without signing in. Opening it uses nothing up, because mail programs open links; the button
 * posts. It is a plain form, so it works without scripts. The page says nothing about the person.
 */
export default async function DataCopyPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!(await readCopyLink(token))) redirect("/data-copy/ended");
  return (
    <Card className="border-border rounded-3xl border ring-0 [--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle className="font-display text-2xl font-medium tracking-tight">{COPY_LINK.title}</CardTitle>
        <CardDescription>{COPY_LINK.page}</CardDescription>
      </CardHeader>
      <CardContent>
        <form method="post" action="/api/data-copy">
          <input type="hidden" name="token" value={token} />
          <Button type="submit" className="w-full rounded-full">
            {COPY_LINK.button}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
