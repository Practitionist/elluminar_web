import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata = { title: "Notify me", robots: { index: false } };

export default function InterestStoppedPage() {
  return (
    <Card className="border-border rounded-3xl border ring-0 [--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle className="font-display text-2xl font-medium tracking-tight">Taken back</CardTitle>
        <CardDescription>We don&apos;t write to you about this any more. You can close this page.</CardDescription>
      </CardHeader>
    </Card>
  );
}
