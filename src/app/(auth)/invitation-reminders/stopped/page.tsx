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
          This address gets no more reminders about invitations from this college or company. If they
          invite it again, it gets that one email. You can close this page.
        </CardDescription>
      </CardHeader>
    </Card>
  );
}
