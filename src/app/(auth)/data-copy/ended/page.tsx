import Link from "next/link";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { COPY_LINK } from "@/lib/privacy/words";

export const metadata = { title: "Your data", robots: { index: false } };

export default function CopyLinkEndedPage() {
  return (
    <Card className="border-border rounded-3xl border ring-0 [--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle className="font-display text-2xl font-medium tracking-tight">{COPY_LINK.endedTitle}</CardTitle>
        <CardDescription>{COPY_LINK.ended}</CardDescription>
      </CardHeader>
      <CardContent className="text-sm">
        <Link href="/complaints" className="font-semibold text-primary hover:underline">
          Write to us
        </Link>
      </CardContent>
    </Card>
  );
}
