import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata = { title: "Reminders stopped", robots: { index: false } };

export default function RemindersStoppedPage() {
  return (
    <Card className="border-border rounded-3xl border ring-0 [--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle className="font-display text-2xl font-medium tracking-tight">
          No more reminders
        </CardTitle>
        <CardDescription>
          We won&apos;t remind you about this again. You can close this page.
        </CardDescription>
      </CardHeader>
    </Card>
  );
}
