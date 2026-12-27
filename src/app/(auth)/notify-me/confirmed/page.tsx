import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata = { title: "Notify me", robots: { index: false } };

export default function InterestConfirmedPage() {
  return (
    <Card className="border-border rounded-3xl border ring-0 [--card-spacing:--spacing(6)]">
      <CardHeader>
        <CardTitle className="font-display text-2xl font-medium tracking-tight">We will tell you</CardTitle>
        <CardDescription>
          You get one email when you can get it. If you change your mind, use the link at the end of the email that brought you
          here. You can close this page.
        </CardDescription>
      </CardHeader>
    </Card>
  );
}
